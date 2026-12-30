/* Additive playoff views. Uses only the existing sanitized public payload. */
(()=>{
'use strict';
const $=(s,r=document)=>r.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>v==null?'—':Number(v).toLocaleString(undefined,{maximumFractionDigits:2});
const isSeed=v=>Number.isInteger(v)&&v>0;
function seasonSeed(D,season,manager){
  const found=(D.managerSeasons||[]).filter(r=>r.season===season&&r.manager===manager);
  return found.length===1&&isSeed(found[0].playoff_seed)?found[0].playoff_seed:null;
}
const names=g=>[g.home_manager,g.away_manager];
const validWinner=g=>names(g).includes(g.winner);

/* Build backward from recorded final or verified semifinal winners. A
   missing/ambiguous round falls back to the original game archive. */
function buildBracket(D,year){
  const games=(D.playoffGames||[]).filter(g=>g.season===year&&g.tier==='CHAMPIONSHIP_PLAYOFF');
  const season=(D.managerSeasons||[]).filter(r=>r.season===year);
  const counts=[...new Set(season.map(r=>r.playoff_team_count))];
  const field=counts.length===1&&isSeed(counts[0])?counts[0]:null;
  if(!field||field<4||field>32||!games.length) return null;
  const numRounds=Math.ceil(Math.log2(field));
  const expected=[field-2**(numRounds-1),...Array.from({length:numRounds-1},(_,i)=>2**(numRounds-2-i))];
  const periods=[...new Set(games.map(g=>g.matchup_period))].sort((a,b)=>a-b);
  if(periods.length>numRounds||periods.some((p,i)=>!Number.isInteger(p)||p!==periods[0]+i)) return null;
  const rounds=periods.map(p=>games.filter(g=>g.matchup_period===p));
  if(rounds.some((r,i)=>r.length!==expected[i]||r.some(g=>!validWinner(g)||!names(g).every(n=>typeof n==='string'&&n)))) return null;
  // A game must be unique within a round, and entrant seeds must be unambiguous.
  if(rounds.some(r=>new Set(r.flatMap(names)).size!==r.length*2)) return null;
  const entrants=[...new Set(games.flatMap(names))];
  const seeds=entrants.map(n=>seasonSeed(D,year,n));
  if(seeds.some(s=>!isSeed(s)||s>field)||new Set(seeds).size!==seeds.length) return null;
  const champ=(D.championships||[]).find(c=>c.season===year&&c.champion);
  const allRounds=rounds.length===numRounds;
  const pending=rounds.length===numRounds-1&&rounds.at(-1).length===2&&!champ;
  if(!allRounds&&!pending) return null;
  const final=allRounds?rounds.at(-1)[0]:null;
  if(champ&&(!final||champ.champion!==final.winner||!names(final).includes(champ.runner_up)||champ.runner_up===champ.champion)) return null;
  const used=new Set();
  let failed=false;
  function node(game,col){
    if(used.has(game)){failed=true;return null;}
    used.add(game);
    const n={kind:'game',game,col,children:[]};
    if(col===0)return n;
    for(const manager of names(game)){
      const feed=rounds[col-1].filter(g=>g.winner===manager);
      if(feed.length===1)n.children.push(node(feed[0],col-1));
      else if(feed.length===0&&col===1&&seasonSeed(D,year,manager)<=2**numRounds-field&&!rounds[0].some(g=>names(g).includes(manager))){
        n.children.push({kind:'bye',manager,col:0,children:[]});
      }else failed=true;
    }
    return n;
  }
  const root=final?node(final,numRounds-1):{kind:'pending',col:numRounds-1,children:rounds.at(-1).map(g=>node(g,numRounds-2))};
  if(failed||used.size!==games.length||entrants.length!==field)return null;
  const columns=Array.from({length:numRounds},()=>[]);
  const links=[];
  let leaf=0;
  function place(n){
    if(!n.children.length)n.position=leaf++;
    else {n.children.forEach(place);n.position=n.children.reduce((sum,x)=>sum+x.position,0)/n.children.length;for(const child of n.children)links.push({from:child,to:n});}
    columns[n.col].push(n);
  }
  place(root);
  return {columns,links,periods,field,root,leaves:leaf,pending,champ};
}
function seedLabel(D,year,name){
  const seed=seasonSeed(D,year,name);
  return `<span class="fam-seed" title="ESPN playoff seed">${seed?'#'+seed:'—'}</span>`;
}
function team(D,year,name,score,winner){
  return `<div class="fam-bracket-team${winner?' is-winner':''}">${seedLabel(D,year,name)}<span class="fam-bracket-name">${esc(name)}${winner?' <span class="fam-check" aria-label="Winner">✓</span>':''}</span><strong>${fmt(score)}</strong></div>`;
}
function roundName(index,count){
  const remaining=count-index;
  return remaining===1?'Championship':remaining===2?'Semifinals':remaining===3?'Quarterfinals':`Round ${index+1}`;
}
function gameMarkup(D,year,n,bracket){
  if(n.kind==='bye')return `<div class="fam-bracket-card fam-bracket-bye"><small>First-round bye</small>${team(D,year,n.manager,null,false)}<span class="fam-card-foot">Entered next recorded round</span></div>`;
  if(n.kind==='pending')return `<div class="fam-bracket-card fam-bracket-pending"><small>Final result not archived</small>${n.children.map(c=>team(D,year,c.game.winner,null,false)).join('')}<span class="fam-card-foot">Semifinal winners • awaiting recorded final</span></div>`;
  const g=n.game;
  const final=n===bracket.root&&bracket.champ;
  return `<div class="fam-bracket-card${final?' fam-bracket-final':''}"><small>${final?'🏆 Title game':`Matchup period ${g.matchup_period}`}</small>${team(D,year,g.home_manager,g.home_score,g.winner===g.home_manager)}${team(D,year,g.away_manager,g.away_score,g.winner===g.away_manager)}<span class="fam-card-foot">Margin ${fmt(g.margin)} pts${final?' • final':''}</span></div>`;
}
function renderBracket(D,year,root,list){
  const b=buildBracket(D,year);
  root.replaceChildren();
  if(!b){root.innerHTML='<p class="fam-bracket-note">A complete connected bracket cannot be verified for this season yet. The original recorded games remain available below.</p>';list.hidden=false;return false;}
  const periodHeight=138, center=n=>n.position*periodHeight+periodHeight/2;
  const status=b.champ?`🏆 ${esc(b.champ.champion)} • champion`:b.pending?'Final result not yet archived':'Title-game result recorded; final standings not yet confirmed';
  root.innerHTML=`<div class="fam-bracket-meta"><span><strong>${year}</strong> • ${b.field} playoff teams</span><strong class="fam-bracket-status">${status}</strong></div><p class="fam-bracket-note">Seeds are the ESPN playoff seeds for the selected season. Lines connect recorded winners to their next title-path game. On smaller screens, swipe across the bracket.</p><div class="fam-bracket-scroll" tabindex="0" aria-label="${year} championship bracket, horizontally scrollable"><div class="fam-bracket-grid" style="--fam-rounds:${b.columns.length};--fam-stage:${b.leaves*periodHeight}px">${b.columns.map((col,i)=>`<section class="fam-bracket-column"><header><strong>${roundName(i,b.columns.length)}</strong><small>${b.periods[i]?'Period '+b.periods[i]:'Not yet archived'}</small></header><div class="fam-bracket-stage">${b.links.filter(l=>l.from.col===i).map(l=>{const from=center(l.from),to=center(l.to),top=Math.min(from,to),h=Math.abs(from-to);return `<span class="fam-bracket-line" aria-hidden="true" style="--start:${from}px;--end:${to}px;--top:${top}px;--length:${h}px"></span><span class="fam-bracket-line-end" aria-hidden="true" style="--end:${to}px"></span>`;}).join('')}${col.map(n=>`<div class="fam-bracket-node" style="top:${center(n)}px">${gameMarkup(D,year,n,b)}</div>`).join('')}</div></section>`).join('')}</div></div>`;
  return true;
}

function addPlayoffViews(D){
  const list=$('#playoffList'),select=$('#playoffSeason');
  if(!list||!select||$('#famBracketPanel'))return;
  const panel=document.createElement('div');
  panel.id='famBracketPanel';panel.className='fam-bracket-panel';
  panel.innerHTML='<div class="fam-bracket-toolbar"><div class="segmented" aria-label="Playoff archive view"><button type="button" data-view="bracket" class="active" aria-pressed="true">Bracket</button><button type="button" data-view="games" aria-pressed="false">Game cards</button></div></div><div id="famBracketContent"></div>';
  list.before(panel);
  let view='bracket',available=false;
  const content=$('#famBracketContent',panel),buttons=[...panel.querySelectorAll('button')];
  function apply(){
    content.hidden=view==='games';
    list.hidden=available&&view==='bracket';
    buttons.forEach(btn=>{const active=btn.dataset.view===view;btn.classList.toggle('active',active);btn.setAttribute('aria-pressed',String(active));});
  }
  function refresh(){available=renderBracket(D,Number(select.value),content,list);apply();}
  buttons.forEach(btn=>btn.addEventListener('click',()=>{view=btn.dataset.view;apply();}));
  select.addEventListener('change',refresh);
  refresh();
}

function seedHistory(D){
  const target=$('#champions .champ-layout');
  if(!target||$('#famSeedHistory'))return;
  const titles=(D.championships||[]).filter(c=>c.champion).map(c=>({season:c.season,champion:c.champion,runner:c.runner_up,seed:seasonSeed(D,c.season,c.champion),runnerSeed:seasonSeed(D,c.season,c.runner_up)})).sort((a,b)=>b.season-a.season);
  if(!titles.length)return;
  const tally=new Map();
  for(const c of titles)if(c.seed)tally.set(c.seed,(tally.get(c.seed)||0)+1);
  const known=titles.filter(c=>c.seed).length;
  const allSeeds=[...new Set((D.managerSeasons||[]).filter(r=>titles.some(c=>c.season===r.season)&&isSeed(r.playoff_seed)&&isSeed(r.playoff_team_count)&&r.playoff_seed<=r.playoff_team_count).map(r=>r.playoff_seed))].sort((a,b)=>a-b);
  const top=tally.get(1)||0, share=n=>known?`${(n/known*100).toFixed(1)}%`:'—';
  const panel=document.createElement('section');panel.id='famSeedHistory';panel.className='fam-seed-panel';
  panel.innerHTML=`<div class="fam-seed-head"><div><h3>Championships by playoff seed</h3><p>Completed seasons only • ${known} of ${titles.length} champions have a recorded ESPN seed.</p></div><div class="fam-seed-stat"><small>#1 seed championships</small><strong>${top} / ${known} <span>(${share(top)})</span></strong></div></div><div class="fam-seed-layout"><div class="fam-seed-bars" aria-label="Championship count by seed">${allSeeds.map(s=>{const v=tally.get(s)||0;return `<div class="fam-seed-bar"><span>#${s}</span><div class="fam-seed-track"><div style="width:${known?v/known*100:0}%"></div></div><strong>${v}</strong><small>${share(v)}</small></div>`;}).join('')}<p class="fam-bracket-note">Percentages are each seed’s share of known championship wins, not the probability of winning in a future season.</p></div><div class="fam-seed-table" tabindex="0" aria-label="Champion and runner-up seeds by season"><table><thead><tr><th>Year</th><th>Champion</th><th>Runner-up</th></tr></thead><tbody>${titles.map(c=>`<tr><td>${c.season}</td><td>${esc(c.champion)} <span class="fam-seed">${c.seed?'#'+c.seed:'—'}</span></td><td>${esc(c.runner||'—')} <span class="fam-seed">${c.runnerSeed?'#'+c.runnerSeed:'—'}</span></td></tr>`).join('')}</tbody></table></div></div>`;
  target.after(panel);
}
/* ESPN's season-complete flag is authoritative; the configured regular
   season cutoff detects playoffs even before the first result is archived. */
function seasonPhase(D){
  const year=Number(D.meta?.currentSeason);
  const status=(D.timeline||[]).find(r=>Number(r.season)===year);
  if(status?.season_complete===true)return 'offseason';
  const cutoff=Number(D.meta?.regularSeasonMatchupCount),period=Number(status?.current_matchup_period);
  if((Number.isInteger(cutoff)&&cutoff>0&&Number.isInteger(period)&&period>cutoff)||
     D.meta?.regularSeasonComplete===true||
     (D.playoffGames||[]).some(g=>g.season===year&&g.tier==='CHAMPIONSHIP_PLAYOFF'))return 'playoffs';
  return 'regular';
}
function latestTitleGames(D,year){
  const games=(D.playoffGames||[]).filter(g=>g.season===year&&g.tier==='CHAMPIONSHIP_PLAYOFF');
  if(!games.length)return {period:null,games:[]};
  const period=Math.max(...games.map(g=>g.matchup_period));
  return {period,games:games.filter(g=>g.matchup_period===period)};
}
/* Leave the landing section, league stats, quick links and counting guide
   in their original positions; only reorder the season-specific content. */
function placeSeasonSections(phase,anchor,week,playoffs,champions){
  const [first,second]=phase==='regular'?[week,playoffs]:[playoffs,week];
  anchor.after(first);
  first.after(second);
  if(phase==='offseason')second.after(champions);
}
function prioritizeSeason(D){
  const phase=seasonPhase(D),main=$('main'),week=$('#week'),playoffs=$('#playoffs'),champions=$('#champions');
  const anchor=$('#countingGuide')||$('.quick-nav');
  if(!main||!week||!playoffs||!champions||anchor?.parentElement!==main)return;
  main.dataset.seasonPhase=phase;
  placeSeasonSections(phase,anchor,week,playoffs,champions);
  if(phase==='regular')return;
  const latestCompleted=(D.championships||[]).filter(c=>c.champion).reduce((year,c)=>Math.max(year,c.season),0);
  const year=phase==='offseason'?(latestCompleted||D.meta.currentSeason):D.meta.currentSeason;
  // Preserve the historical selector and cards, including a season with no results yet.
  const select=$('#playoffSeason');
  if(select&&!Array.from(select.options).some(o=>Number(o.value)===year)){
    select.prepend(new Option(String(year),String(year)));
  }
  if(select){select.value=String(year);select.dispatchEvent(new Event('change',{bubbles:true}));}
  const heading=$('#playoffs .section-heading h2');
  if(heading)heading.textContent=phase==='playoffs'?'Current Playoffs & Championship Bracket':'Latest Championship & Playoff Archive';
  const title=$('#weekTitle'),badge=$('#weekBadge'),sub=$('#weekSubtitle'),head=$('#week .week-card-head h3');
  if(title)title.textContent=title.textContent.replace('Results & Standings','Regular-Season Results & Standings');
  if(badge)badge.textContent=badge.textContent.replace(' final',' regular season');
  if(head)head.textContent='Latest regular-season matchups';
  if(sub)sub.textContent='The regular-season scoreboard and standings are preserved below. Follow the title-playoff results in the championship bracket.';
  const panel=document.createElement('div');panel.id='famPostseasonStatus';panel.className='fam-postseason-status';
  const {period,games}=latestTitleGames(D,year);
  const champ=(D.championships||[]).find(c=>c.season===year&&c.champion);
  panel.innerHTML=`<div><strong>${year} ${phase==='offseason'?'completed championship':'latest recorded title playoffs'}${period?' • Period '+period:''}</strong>${champ?`<p>Champion: ${esc(champ.champion)} ${seedLabel(D,year,champ.champion)}</p>`:''}<div class="fam-latest-games">${games.length?games.map(g=>`<div class="fam-latest-game">${team(D,year,g.home_manager,g.home_score,g.winner===g.home_manager)}${team(D,year,g.away_manager,g.away_score,g.winner===g.away_manager)}</div>`).join(''):'<p>No completed title-playoff results have been archived for this season yet.</p>'}</div></div>`;
  $('#playoffs .section-heading')?.after(panel);
}
function boot(){
  let tries=0;
  const timer=setInterval(()=>{
    const D=window.FAM_PUBLIC_DATA;
    if(D&&$('#playoffSeason')&&$('#weekTitle')?.textContent!=='Weekly Hub'&&$('#champTimeline')?.children.length){
      clearInterval(timer);addPlayoffViews(D);seedHistory(D);prioritizeSeason(D);
    }else if(++tries>200)clearInterval(timer);
  },50);
}
if(typeof module==='object'&&module.exports){module.exports={buildBracket,seasonSeed,seasonPhase,latestTitleGames,placeSeasonSections};return;}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
