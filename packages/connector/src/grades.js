/**
 * Grade posting through Assignment and Grade Services. Graded placements get a line item when the
 * instructor places them. Scores (out of 100):
 *   reading with a chapter that has a comprehension check: the best check score, as a percentage;
 *   reading without a check: 100 once the chapter is marked complete;
 *   vendor assessment: the best vendor-signed result, as a percentage;
 *   reading with assessments inside it that count toward it: the average of the reading's own score and each one's
 *   best result, where a part not done yet counts as zero once any part is done.
 * An assessment inside a reading may instead have its own column, which the connector makes.
 * A scorer result whose re-run gave a different result is left out (spec: Re-run check).
 * Only the final score joins the LMS's data; codes, lookup IDs and item-level results never do.
 */
/** The assessments inside a reading placement. */
export const embedsOf = (p) => (p.embeds ? JSON.parse(p.embeds) : []);

/** @param {{ db: any, lti: any, platforms: any[], audit: Function, assessmentTitle?: (vendor: string, assessment: string) => Promise<string | undefined> }} o */
export function createGrades({ db, lti, platforms, audit, assessmentTitle }) {
  const placements = db.prepare(`SELECT p.*, l.lineitem_url, l.score_maximum FROM placements p JOIN line_items l ON l.placement_id = p.id`);
  const resultsFor = db.prepare(`SELECT r.type, r.payload FROM results r JOIN enrollments e ON e.id = r.enrollment_id
    WHERE e.platform_id = ? AND e.context_id = ? AND e.subject = ? AND r.type IN ('chapter_complete', 'check_result', 'assessment_result')`);
  const subjects = db.prepare('SELECT DISTINCT subject FROM enrollments WHERE platform_id = ? AND context_id = ?');
  const last = db.prepare('SELECT score FROM grade_posts WHERE placement_id = ? AND subject = ?');
  const record = db.prepare(`INSERT INTO grade_posts (placement_id, subject, score, posted) VALUES (?, ?, ?, ?)
    ON CONFLICT(placement_id, subject) DO UPDATE SET score = excluded.score, posted = excluded.posted`);

  const withEmbeds = db.prepare('SELECT * FROM placements WHERE embeds IS NOT NULL AND lineitems_url IS NOT NULL');
  const column = db.prepare('SELECT lineitem_url FROM embed_line_items WHERE placement_id = ? AND vendor = ? AND assessment = ?');
  const addColumn = db.prepare(`INSERT INTO embed_line_items (placement_id, vendor, assessment, lineitem_url) VALUES (?, ?, ?, ?)
    ON CONFLICT(placement_id, vendor, assessment) DO UPDATE SET lineitem_url = excluded.lineitem_url`);
  const lastEmbed = db.prepare('SELECT score FROM embed_grade_posts WHERE placement_id = ? AND vendor = ? AND assessment = ? AND subject = ?');
  const recordEmbed = db.prepare(`INSERT INTO embed_grade_posts (placement_id, vendor, assessment, subject, score, posted) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(placement_id, vendor, assessment, subject) DO UPDATE SET score = excluded.score, posted = excluded.posted`);

  const round = (x) => Math.round(x * 100) / 100;
  const best = (rs) => round(Math.max(...rs.map((c) => c.score / c.max_score)) * 100);
  function scoreFor(p, all) {
    const rows = all.map((r) => JSON.parse(r.payload)).filter((x) => x.rerun !== 'mismatch');
    const assessed = (vendor, assessment) => {
      const rs = rows.filter((x) => x.type === 'assessment_result' && x.vendor_id === vendor && x.assessment_id === assessment && x.max_score > 0);
      return rs.length ? best(rs) : null;
    };
    if (p.kind === 'assessment') return assessed(p.vendor, p.assessment);
    if (p.kind !== 'reading') return null;
    const counted = embedsOf(p).filter((e) => e.grade === 'reading');
    const parts = [readingAlone(p, rows), ...counted.map((e) => assessed(e.vendor, e.assessment))];
    return parts.every((x) => x == null) ? null : round(parts.reduce((s, x) => s + (x ?? 0), 0) / parts.length);
  }
  function readingAlone(p, rows) {
    const items = rows.filter((x) => x.book === p.book && (p.chapter == null || x.chapter === p.chapter));
    const checks = items.filter((x) => x.type === 'check_result' && x.max_score > 0);
    if (checks.length) return best(checks);
    if (p.chapter != null && items.some((x) => x.type === 'chapter_complete')) return 100;
    return null;
  }

  /** Makes the gradebook columns a reading's assessments need, once. A failure is tried again at the next sync. */
  async function ensureColumns(p) {
    const platform = platforms.find((x) => x.id === p.platform_id);
    if (!platform || !p.lineitems_url) return;
    for (const e of embedsOf(p).filter((x) => x.grade === 'own')) {
      if (await column.get(p.id, e.vendor, e.assessment)) continue;
      try {
        const label = (await assessmentTitle?.(e.vendor, e.assessment)) ?? e.assessment;
        const url = await lti.lineItem(platform, p.lineitems_url, { label, resourceId: `${e.vendor}/${e.assessment}`, resourceLinkId: p.resource_link_id, scoreMaximum: 100 });
        await addColumn.run(p.id, e.vendor, e.assessment, url);
      } catch (err) { await audit('system', 'column_failed', { placement: p.id, assessment: `${e.vendor}/${e.assessment}`, reason: err.message }); }
    }
  }

  return {
    scoreFor,
    ensureColumns,
    async postPending() {
      const stats = { posted: 0, unchanged: 0, failed: 0 };
      const post = async (p, columnUrl, maximum, subject, pct, previous, save) => {
        if (pct == null) return;
        const score = round((pct / 100) * maximum);
        if (previous?.score === score) { stats.unchanged++; return; }
        try {
          await lti.postScore(platforms.find((x) => x.id === p.platform_id), columnUrl, subject, score, maximum);
          await save(score, new Date().toISOString());
          stats.posted++;
        } catch (e) {
          stats.failed++;
          await audit('system', 'grade_post_failed', { placement: p.id, reason: e.message });
        }
      };
      for (const p of await withEmbeds.all()) {
        await ensureColumns(p);
        for (const e of embedsOf(p).filter((x) => x.grade === 'own')) {
          const url = (await column.get(p.id, e.vendor, e.assessment))?.lineitem_url;
          if (!url) continue;
          for (const { subject } of await subjects.all(p.platform_id, p.context_id))
            await post(p, url, 100, subject, scoreFor({ kind: 'assessment', ...e }, await resultsFor.all(p.platform_id, p.context_id, subject)),
              await lastEmbed.get(p.id, e.vendor, e.assessment, subject), (score, at) => recordEmbed.run(p.id, e.vendor, e.assessment, subject, score, at));
        }
      }
      for (const p of await placements.all()) {
        if (!platforms.some((x) => x.id === p.platform_id)) continue;
        for (const { subject } of await subjects.all(p.platform_id, p.context_id)) {
          await post(p, p.lineitem_url, p.score_maximum, subject, scoreFor(p, await resultsFor.all(p.platform_id, p.context_id, subject)),
            await last.get(p.id, subject), (score, at) => record.run(p.id, subject, score, at));
        }
      }
      return stats;
    },
  };
}
