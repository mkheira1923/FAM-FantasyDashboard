'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync,readdirSync}=require('node:fs');
const {join}=require('node:path');
const {gunzipSync}=require('node:zlib');
const vm=require('node:vm');
const {buildBracket,seasonSeed,seasonPhase,latestTitleGames,placeSeasonSections}=require('../assets/playoff-insights.js');

const dataDir=join(__dirname,'../data'),window={};
for(const file of readdirSync(dataDir).filter(f=>f.endsWith('.payload.js'))){
  vm.runInNewContext(readFileSync(join(dataDir,file),'utf8'),{window},{timeout:1000});
}
const D={};
for(const compressed of Object.values(window.FAM_PAYLOADS)){
  const chunk=JSON.parse(gunzipSync(Buffer.from(compressed,'base64')).toString());
  for(const [k,v] of Object.entries(chunk))D[k]=Array.isArray(D[k])&&Array.isArray(v)?D[k].concat(v):v;
}
test('all completed archived title paths preserve every recorded game, winner and seed',()=>{
  for(const c of D.championships.filter(c=>c.champion)){
    const b=buildBracket(D,c.season);
    assert.ok(b,`Missing connected bracket: ${c.season}`);
    assert.equal(b.root.game.winner,c.champion);
    assert.equal(b.root.kind,'game');
    const games=b.columns.flat().filter(n=>n.kind==='game').map(n=>n.game);
    assert.equal(games.length,D.playoffGames.filter(g=>g.season===c.season).length);
    assert.equal(new Set(games).size,games.length);
    for(const {from,to} of b.links){
      assert.equal(to.col,from.col+1);
      const winner=from.kind==='bye'?from.manager:from.game.winner;
      assert.ok([to.game.home_manager,to.game.away_manager].includes(winner));
      assert.ok(seasonSeed(D,c.season,winner)>0);
    }
  }
});
test('six-, seven-, and eight-team historical formats show verified byes',()=>{
  for(const [year,count] of [[2010,0],[2011,2],[2025,1]]){
    const b=buildBracket(D,year);
    assert.equal(b.columns.flat().filter(n=>n.kind==='bye').length,count);
  }
});
test('missing final does not invent scores, winner or championship',()=>{
  const fixture=structuredClone(D);
  fixture.championships=fixture.championships.filter(c=>c.season!==2025);
  const period=Math.max(...fixture.playoffGames.filter(g=>g.season===2025).map(g=>g.matchup_period));
  fixture.playoffGames=fixture.playoffGames.filter(g=>g.season!==2025||g.matchup_period!==period);
  const b=buildBracket(fixture,2025);
  assert.ok(b.pending);
  assert.equal(b.root.kind,'pending');
  assert.equal(b.root.game,undefined);
  assert.equal(b.champ,undefined);
  assert.equal(b.root.children.length,2);
});
test('ambiguous or incomplete data falls back rather than inventing a path',()=>{
  const fixture=structuredClone(D);
  fixture.playoffGames.splice(fixture.playoffGames.findIndex(g=>g.season===2010),1);
  assert.equal(buildBracket(fixture,2010),null);
  const duplicate=structuredClone(D);
  duplicate.managerSeasons.push(duplicate.managerSeasons.find(r=>r.season===2010&&r.manager==='Vic Singh'));
  assert.equal(buildBracket(duplicate,2010),null);
});
test('regular game counts and both perspectives reconcile',()=>{
  const scores=D.weeklyScores;
  assert.equal(scores.filter(s=>s.tier==='REGULAR_SEASON').length,D.meta.recordedRegularGames*2);
  const key=(s,flip=false)=>JSON.stringify([s.season,s.week,s.tier,flip?s.opponent:s.manager,flip?s.opponent_score:s.score,flip?s.manager:s.opponent,flip?s.score:s.opponent_score,flip?({W:'L',L:'W',T:'T'}[s.result]):s.result]);
  const counts=new Map();
  for(const s of scores)counts.set(key(s),(counts.get(key(s))||0)+1);
  for(const s of scores)assert.equal(counts.get(key(s)),counts.get(key(s,true)));
});
test('career regular and competitive counts and win rates match the score archive',()=>{
  for(const m of D.currentManagers){
    for(const [prefix,tiers] of [['regular',['REGULAR_SEASON']],['playoff',['CHAMPIONSHIP_PLAYOFF']],['combined',['REGULAR_SEASON','CHAMPIONSHIP_PLAYOFF']]]){
      const r=D.weeklyScores.filter(s=>s.manager===m.manager&&tiers.includes(s.tier));
      const wins=r.filter(s=>s.result==='W').length,losses=r.filter(s=>s.result==='L').length,ties=r.filter(s=>s.result==='T').length;
      assert.deepEqual([m[prefix+'_wins'],m[prefix+'_losses'],m[prefix+'_ties']],[wins,losses,ties],m.manager+' '+prefix);
      if(prefix!=='playoff')assert.ok(Math.abs(m[prefix+'_win_pct']-(r.length?(wins+ties*.5)/r.length:0))<.000051);
    }
    assert.equal(m.championships,D.championships.filter(c=>c.champion===m.manager).length);
  }
});

test('season phase follows ESPN status rather than calendar dates',()=>{
  const fixture=(period,complete=false,cutoff=14)=>({meta:{currentSeason:2026,regularSeasonMatchupCount:cutoff},timeline:[{season:2026,current_matchup_period:period,season_complete:complete}],playoffGames:[]});
  assert.equal(seasonPhase(fixture(14)),'regular');
  assert.equal(seasonPhase(fixture(15)),'playoffs');
  assert.equal(seasonPhase(fixture(17,true)),'offseason');
  assert.equal(seasonPhase(fixture(15,false,15)),'regular');
  assert.equal(seasonPhase(fixture(1,false,null)),'regular');
  assert.equal(seasonPhase(fixture(1,false,13)),'regular');
  assert.equal(seasonPhase({...fixture(15,false,null),playoffGames:[{season:2026,tier:'CHAMPIONSHIP_PLAYOFF'}]}),'playoffs');
});
test('latest title scores exclude consolation and never fabricate a final',()=>{
  const year=D.meta.currentSeason;
  const actual=latestTitleGames(D,year);
  assert.ok(actual.games.every(g=>g.matchup_period===actual.period&&g.tier==='CHAMPIONSHIP_PLAYOFF'));
  assert.deepEqual(latestTitleGames({playoffGames:[]},year),{period:null,games:[]});
});

test('landing introduction is always first, then the two season sections in the correct order',()=>{
  const initial=['home','leagueStats','quick-nav','countingGuide','week','current','standings','champions','h2h','records','managers','history','scores','playoffs','draft'];
  for(const phase of ['regular','playoffs','offseason']){
    const order=initial.slice();
    const node=id=>({id,after(item){order.splice(order.indexOf(item.id),1);order.splice(order.indexOf(id)+1,0,item.id);}});
    placeSeasonSections(phase,node('countingGuide'),node('week'),node('playoffs'),node('champions'));
    assert.deepEqual(order.slice(0,4),initial.slice(0,4));
    assert.deepEqual(order.slice(4,6),phase==='regular'?['week','playoffs']:['playoffs','week']);
    if(phase==='offseason')assert.equal(order[6],'champions');
    assert.deepEqual(order.slice().sort(),initial.slice().sort());
    assert.deepEqual(order.filter(x=>!['week','playoffs',...(phase==='offseason'?['champions']:[])].includes(x)),
      initial.filter(x=>!['week','playoffs',...(phase==='offseason'?['champions']:[])].includes(x)));
  }
});
