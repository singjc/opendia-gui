import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readResults, filterResultRows, sortResultRows, matchesColumnFilters } from '../src/results.ts';

const fixture = new Blob(['\uFEFFfilename\tFullPeptideName\tProteinName\tm_score\tIntensity\tRT\n',
  'runA\tPEPTIDEK\tP1\t0.005\t10000\t100\n',
  'runB\tOTHERK\tP2\t0.02\t1000000\t200\n',
  'runA\tPEPTIDEK\tP1\t0.001\t1000\t101\n']);

test('reads OpenDIA-style results with BOM and computes whole-file plots', async () => {
  const data = await readResults(fixture);
  assert.equal(data.totalRows, 3);
  assert.equal(data.rows.length, 3);
  assert.equal(data.peptideCount, 2);
  assert.equal(data.proteinCount, 2);
  assert.deepEqual(data.runs, [{label:'runA', count:2}, {label:'runB', count:1}]);
  assert.equal(data.qCount, 3);
  assert.equal(data.qBins.reduce((n, x) => n + x.count, 0), 3);
  assert.equal(data.intensityBins.reduce((n, x) => n + x.count, 0), 3);
  assert.equal(filterResultRows(data.rows, 'pep', 'runA', 0.01).count, 2);
  assert.equal(filterResultRows(data.rows, '', '', 0.01).count, 2);
});

test('table row cap is declared while summaries still cover full file', async () => {
  const data = await readResults(fixture, 1);
  assert.equal(data.totalRows, 3);
  assert.equal(data.rows.length, 1);
  assert.equal(data.runs.reduce((n, x) => n + x.count, 0), 3);
});

test('reports malformed rows and missing q-value column without inventing scores', async () => {
  const data = await readResults(new Blob(['filename\tSequence\nrunA\tA\nmissing\n']));
  assert.equal(data.malformedRows, 1);
  assert.equal(data.qCount, 0);
  assert.equal(data.columns.some(c => c.kind === 'q'), false);
  await assert.rejects(readResults(new Blob(['only-column\n1\n'])), /tab-separated/);
});

test('feature table sort preserves exact 64-bit identities and numeric q-value order',()=>{
  const columns=[{kind:'featureId',label:'feature_id',sourceIndex:0},{kind:'q',label:'m_score',sourceIndex:1}];
  const rows=[{cells:['8486034102168147588','0.04'],run:'a',q:.04},
              {cells:['8486034102168147587','0.003'],run:'a',q:.003},
              {cells:['123','0.1'],run:'a',q:.1}];
  assert.deepEqual(sortResultRows(rows,columns,{kind:'featureId',direction:'asc'}).map(r=>r.cells[0]),['123','8486034102168147587','8486034102168147588']);
  assert.deepEqual(filterResultRows(rows,'','',null,2,0,columns,{kind:'q',direction:'asc'}).rows.map(r=>r.cells[1]),['0.003','0.04']);
});


test('column filters apply before numeric sorting and virtual slicing, with exact 64-bit IDs',()=>{
  const columns=[
    {kind:'featureId',label:'feature_id',sourceIndex:0},
    {kind:'q',label:'m_score',sourceIndex:1},
    {kind:'peptide',label:'FullPeptideName',sourceIndex:2},
    {kind:'decoy',label:'decoy',sourceIndex:3},
  ];
  const rows=[
    {cells:['9007199254740992','0.001','ABC','0'],run:'r',q:.001},
    {cells:['9007199254740993','0.02','abcdef','0'],run:'r',q:.02},
    {cells:['9007199254740994','0.007','ABCDEF','1'],run:'r',q:.007},
  ];
  const byId={featureId:{text:'9007199254740993'}};
  assert.deepEqual(filterResultRows(rows,'','',null,20,0,columns,null,byId).rows.map(r=>r.cells[0]),['9007199254740993']);
  const filters={q:{min:'0.005',max:'0.05'},peptide:{text:'abc'},decoy:{text:'0'}};
  assert.deepEqual(filterResultRows(rows,'','',null,1,0,columns,{kind:'q',direction:'asc'},filters).rows.map(r=>r.cells[0]),['9007199254740993']);
  assert.equal(matchesColumnFilters(['','0','ABC','0'],columns,{featureId:{text:'[empty]'}}),true);
  assert.equal(matchesColumnFilters(['1','0','ABC','false'],columns,{decoy:{text:'0'}}),true);
  assert.equal(matchesColumnFilters(['1','0','ABC','decoy'],columns,{decoy:{text:'1'}}),true);
  assert.equal(matchesColumnFilters(['1','0','ABC',''],columns,{decoy:{text:'[empty]'}}),true);
  assert.equal(matchesColumnFilters(['1','NaN','ABC','0'],columns,{q:{min:'0'}}),false);
  assert.equal(matchesColumnFilters(['1','','ABC','0'],columns,{q:{min:'0'}}),false);
});
