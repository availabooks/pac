import { expect, it } from 'vitest';
import { chapterPoints } from '../src/points.js';

it('lists the elements of a chapter\'s body that have IDs, labelled by heading or first words', () => {
  expect(chapterPoints(`<!DOCTYPE html><html><head><title id="t">T</title></head><body>
    <h1>One</h1><h2 id="a"><span>1.1</span>  Pond
    edges</h2><p id="p">${'word '.repeat(40)}</p><section id="s"><h3 id="inner">Reeds</h3><p>x</p></section>
    <div><p id="deep">no</p></div><script id="js">1</script><form id="f"></form><p id="a">twice</p><p id="end">no</p><hr id="line"></body></html>`))
    .toEqual([{ id: 'a', label: '1.1 Pond edges' }, { id: 'p', label: `${'word '.repeat(15)}word…` }, { id: 's', label: 'Reeds' }, { id: 'line', label: 'line' }]);
});
