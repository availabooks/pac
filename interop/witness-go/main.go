// Checks PacPort's registry log and witness against independent Go implementations:
//   - consistency proofs from proofs.json against golang.org/x/mod/sumdb/tlog (ProveTree, CheckTree)
//   - the published checkpoint: the steward's signed note and witness cosignatures (cosignature/v1) with
//     transparency-dev/formats/note, and the entry bundles' Merkle root with tlog
//   - a running pacport-witness, driven as a C2SP tlog-witness client with proofs made by tlog
// Usage: go run . -proofs proofs.json -log <log URL> -origin <origin> -steward <base64url key>
//          -witness <name>=<base64url key> -witness-url <url of a pacport-witness for -test-origin> -test-key <file>
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"

	fnote "github.com/transparency-dev/formats/note"
	"golang.org/x/mod/sumdb/note"
	"golang.org/x/mod/sumdb/tlog"
)

var failed int

func check(ok bool, what string, args ...any) {
	if ok {
		fmt.Printf("ok    %s\n", fmt.Sprintf(what, args...))
	} else {
		failed++
		fmt.Printf("FAIL  %s\n", fmt.Sprintf(what, args...))
	}
}

func b64url(s string) []byte {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		log.Fatal(err)
	}
	return b
}

// keyHash: first 4 bytes of SHA-256(name || "\n" || type || key), the signed-note key ID.
func vkey(name string, typ byte, pub []byte) string {
	h := sha256.New()
	h.Write([]byte(name + "\n"))
	h.Write([]byte{typ})
	h.Write(pub)
	return fmt.Sprintf("%s+%x+%s", name, h.Sum(nil)[:4], base64.StdEncoding.EncodeToString(append([]byte{typ}, pub...)))
}

type memHashes map[int64]tlog.Hash

func (m memHashes) ReadHashes(idx []int64) ([]tlog.Hash, error) {
	out := make([]tlog.Hash, len(idx))
	for i, x := range idx {
		h, ok := m[x]
		if !ok {
			return nil, fmt.Errorf("missing hash %d", x)
		}
		out[i] = h
	}
	return out, nil
}

func store(leaves []tlog.Hash) memHashes {
	m := memHashes{}
	for i, l := range leaves {
		hs, err := tlog.StoredHashesForRecordHash(int64(i), l, m)
		if err != nil {
			log.Fatal(err)
		}
		base := tlog.StoredHashIndex(0, int64(i))
		for j, h := range hs {
			m[base+int64(j)] = h
		}
	}
	return m
}

func proofsCheck(path string) {
	raw, err := os.ReadFile(path)
	if err != nil {
		log.Fatal(err)
	}
	var in struct {
		Leaves []string            `json:"leaves"`
		Proofs map[string][]string `json:"proofs"`
	}
	if err := json.Unmarshal(raw, &in); err != nil {
		log.Fatal(err)
	}
	leaves := make([]tlog.Hash, len(in.Leaves))
	same := true
	for i := range in.Leaves {
		copy(leaves[i][:], must(base64.StdEncoding.DecodeString(in.Leaves[i])))
		if leaves[i] != tlog.RecordHash([]byte(fmt.Sprintf("entry %d", i))) {
			same = false
		}
	}
	check(same, "leaf hashes match tlog.RecordHash for %d leaves", len(leaves))
	hs := store(leaves)
	agree, verify := 0, 0
	for n := int64(1); n <= int64(len(leaves)); n++ {
		rn := must(tlog.TreeHash(n, hs))
		for m := int64(1); m < n; m++ {
			ours := in.Proofs[fmt.Sprintf("%d,%d", m, n)]
			theirs := must(tlog.ProveTree(n, m, hs))
			if len(ours) == len(theirs) {
				eq := true
				for i := range ours {
					eq = eq && ours[i] == base64.StdEncoding.EncodeToString(theirs[i][:])
				}
				if eq {
					agree++
				}
			}
			p := make(tlog.TreeProof, len(ours))
			for i := range ours {
				copy(p[i][:], must(base64.StdEncoding.DecodeString(ours[i])))
			}
			if tlog.CheckTree(p, n, rn, m, must(tlog.TreeHash(m, hs))) == nil {
				verify++
			}
		}
	}
	total := len(leaves) * (len(leaves) - 1) / 2
	check(agree == total, "PacPort's consistency proofs equal tlog.ProveTree's (%d of %d size pairs)", agree, total)
	check(verify == total, "tlog.CheckTree accepts PacPort's proofs (%d of %d)", verify, total)
}

func get(url string) []byte {
	r, err := http.Get(url)
	if err != nil {
		log.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	if r.StatusCode != 200 {
		log.Fatalf("%s: %d", url, r.StatusCode)
	}
	return b
}

func publishedCheck(logURL, origin, steward, witness string) {
	cp := get(strings.TrimSuffix(logURL, "/") + "/checkpoint")
	sv := must(note.NewVerifier(vkey(origin, 1, b64url(steward))))
	i := strings.LastIndex(witness, "=")
	wname, wpub := witness[:i], b64url(witness[i+1:])
	wv := must(fnote.NewVerifierForCosignatureV1(vkey(wname, 4, wpub)))
	n, err := note.Open(cp, note.VerifierList(sv, wv))
	check(err == nil, "the published checkpoint opens with the steward's key and the witness's cosignature key")
	if err != nil {
		fmt.Println("     ", err)
		return
	}
	names := map[string]bool{}
	for _, s := range n.Sigs {
		names[s.Name] = true
	}
	check(names[origin] && names[wname], "signed by %s and cosigned by %s", origin, wname)
	lines := strings.Split(n.Text, "\n")
	var size int64
	fmt.Sscan(lines[1], &size)
	var root tlog.Hash
	copy(root[:], must(base64.StdEncoding.DecodeString(lines[2])))
	// Entry bundles (tlog-tiles): each entry as a 2-byte big-endian length and its bytes; 256 to a bundle.
	var leaves []tlog.Hash
	for t := int64(0); t*256 < size; t++ {
		w := size - t*256
		path := fmt.Sprintf("tile/entries/%03d", t)
		if w < 256 {
			path += fmt.Sprintf(".p/%d", w)
		} else {
			w = 256
		}
		b := get(strings.TrimSuffix(logURL, "/") + "/" + path)
		for k := int64(0); k < w; k++ {
			l := int(b[0])<<8 | int(b[1])
			leaves = append(leaves, tlog.RecordHash(b[2:2+l]))
			b = b[2+l:]
		}
	}
	got := must(tlog.TreeHash(size, store(leaves)))
	check(got == root, "tlog.TreeHash of the %d published entries equals the checkpoint's root", size)
}

func witnessCheck(url, origin, keyFile string) {
	var k struct{ Secret string }
	json.Unmarshal(must(os.ReadFile(keyFile)), &k)
	priv := ed25519.NewKeyFromSeed(b64url(k.Secret))
	pub := priv.Public().(ed25519.PublicKey)
	// A signed-note signer for the log, made with x/mod's key encoding.
	skey := "PRIVATE+KEY+" + origin + "+" + strings.Split(vkey(origin, 1, pub), "+")[1] + "+" + base64.StdEncoding.EncodeToString(append([]byte{1}, priv.Seed()...))
	signer := must(note.NewSigner(skey))
	info := strings.Split(strings.TrimSpace(string(get(strings.TrimSuffix(url, "/")+"/"))), "\n")
	wv := must(fnote.NewVerifierForCosignatureV1(info[1]))
	leaves := make([]tlog.Hash, 50)
	for i := range leaves {
		leaves[i] = tlog.RecordHash([]byte(fmt.Sprintf("witness test %d", i)))
	}
	hs := store(leaves)
	cp := func(n int64) []byte {
		root := must(tlog.TreeHash(n, hs))
		return must(note.Sign(&note.Note{Text: fmt.Sprintf("%s\n%d\n%s\n", origin, n, base64.StdEncoding.EncodeToString(root[:]))}, signer))
	}
	post := func(old, n int64, proof tlog.TreeProof, c []byte) (int, string, string) {
		var b bytes.Buffer
		fmt.Fprintf(&b, "old %d\n", old)
		for _, h := range proof {
			fmt.Fprintf(&b, "%s\n", base64.StdEncoding.EncodeToString(h[:]))
		}
		b.WriteString("\n")
		b.Write(c)
		r := must(http.Post(strings.TrimSuffix(url, "/")+"/add-checkpoint", "text/plain", &b))
		defer r.Body.Close()
		body, _ := io.ReadAll(r.Body)
		return r.StatusCode, string(body), r.Header.Get("Content-Type")
	}
	cosigned := func(c []byte, line string) bool {
		_, err := note.Open(append(c, []byte(line)...), note.VerifierList(wv))
		return err == nil
	}
	c10 := cp(10)
	st, body, _ := post(0, 10, nil, c10)
	check(st == 200 && cosigned(c10, body), "the witness cosigns a first checkpoint, and x/mod's note.Open accepts the cosignature (%d)", st)
	st, body, ct := post(0, 30, nil, cp(30))
	check(st == 409 && body == "10\n" && ct == "text/x.tlog.size", "a stale old size gets 409 with the size, as text/x.tlog.size (%d %q %s)", st, body, ct)
	c30 := cp(30)
	st, body, _ = post(10, 30, must(tlog.ProveTree(30, 10, hs)), c30)
	check(st == 200 && cosigned(c30, body), "a tlog.ProveTree proof from 10 to 30 is accepted and cosigned (%d)", st)
	bad := must(tlog.ProveTree(50, 30, hs))
	bad[0][0] ^= 1
	st, _, _ = post(30, 50, bad, cp(50))
	check(st == 422, "a damaged proof gets 422 (%d)", st)
	st, _, _ = post(30, 50, must(tlog.ProveTree(50, 30, hs)), cp(50))
	check(st == 200, "the correct proof then succeeds (%d)", st)
}

func must[T any](v T, err error) T {
	if err != nil {
		log.Fatal(err)
	}
	return v
}

func main() {
	proofs := flag.String("proofs", "proofs.json", "")
	logURL := flag.String("log", "", "")
	origin := flag.String("origin", "", "")
	steward := flag.String("steward", "", "")
	witness := flag.String("witness", "", "")
	wurl := flag.String("witness-url", "", "")
	torigin := flag.String("test-origin", "interop.test/log", "")
	tkey := flag.String("test-key", "", "")
	flag.Parse()
	proofsCheck(*proofs)
	if *logURL != "" {
		publishedCheck(*logURL, *origin, *steward, *witness)
	}
	if *wurl != "" {
		witnessCheck(*wurl, *torigin, *tkey)
	}
	fmt.Printf("%d failed\n", failed)
	if failed > 0 {
		os.Exit(1)
	}
}
