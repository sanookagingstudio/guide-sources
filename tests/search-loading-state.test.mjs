import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Presentation-only contract for the Guide Sources search tab: while the client
// fetch is still resolving the UI must say it is loading, not "0 current results".
// (C-F2: the counter used to render `places.length` from the initial [] before hydration.)
const source = readFileSync('src/components/SearchTab.tsx', 'utf8');

test('search tab starts in a loading state', () => {
  assert.match(source, /const \[loading, setLoading\] = useState\(true\)/);
});

test('search tab clears the loading flag when the fetch resolves or errors', () => {
  // setLoading(false) must live in a finally block so a thrown fetch still ends the spinner.
  assert.match(source, /finally\s*\{\s*setLoading\(false\);\s*\}/);
  assert.match(source, /const loadPlaces = async \(\) => \{\s*setLoading\(true\);/);
});

test('the empty-result message is not shown while loading', () => {
  assert.match(source, /!warning && !loading && places\.length === 0/);
});

test('the results counter shows a loading label instead of "0 current results"', () => {
  // "0 current results" must be gated behind the loading check.
  assert.match(source, /loading \? 'กำลังโหลด…' : selectedPlaces\.length/);
  assert.match(source, /ผลการค้นหา \{loading \? '…'/);
  // And a visible loading indicator exists.
  assert.match(source, /role="status"[\s\S]*?กำลังโหลดข้อมูลสถานที่/);
});
