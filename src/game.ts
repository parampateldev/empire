export type Phase='lobby'|'reveal'|'playing'|'finished';
export type Player={id:string;name:string;submitted:boolean;leaderId:string;members:string[];eliminated:boolean};
export function roomCode(){const chars='23456789ABCDEFGHJKMNPQRSTUVWXYZ';return Array.from({length:6},()=>chars[Math.floor(Math.random()*chars.length)]).join('')}
export function capture(players:Record<string,Player>,attackerId:string,targetId:string){
  if(attackerId===targetId)throw new Error('Choose another empire');
  const next=structuredClone(players);
  const attacker=next[attackerId],target=next[targetId];
  if(!attacker||!target||attacker.eliminated||target.eliminated)throw new Error('Invalid capture');
  const claimed=[targetId,...(target.members||[])];
  attacker.members=[...new Set([...(attacker.members||[]),...claimed])];
  target.eliminated=true;target.leaderId=attackerId;
  for(const id of (target.members||[])){if(next[id]){next[id].leaderId=attackerId;next[id].eliminated=true}}
  target.members=[];return next
}
export type Capture={by:string;target:string;moved:string[]};
export function captureEntry(players:Record<string,Player>,by:string,target:string):Capture{return{by,target,moved:[...(players[target]?.members||[])]}}
export function undoCapture(players:Record<string,Player>,entry:Capture){
  const next=structuredClone(players);
  const moved=(entry.moved||[]).filter(id=>next[id]);
  const returned=new Set([entry.target,...(entry.moved||[])]);
  const attacker=next[entry.by],target=next[entry.target];
  if(attacker)attacker.members=(attacker.members||[]).filter(id=>!returned.has(id));
  if(target){target.eliminated=false;target.leaderId=target.id;target.members=moved;for(const id of moved)next[id].leaderId=target.id}
  return next
}
export function winner(players:Record<string,Player>){const alive=Object.values(players).filter(p=>!p.eliminated);return alive.length===1&&Object.keys(players).length>1?alive[0]:null}
export function remainingMs(revealEndsAt:number,now=Date.now()){return Math.max(0,revealEndsAt-now)}
export const TURN_SECONDS=30;
// `names` is the wheel as it was when spun, so every phone draws the same slices
// even if someone joins or leaves later. `land` is how far into the slice it stops.
export type Spin={at:number;names:string[];pick:number;land:number};
export function spinWheel(names:string[],random=Math.random,at=Date.now()):Spin{
  return{at,names,pick:Math.floor(random()*names.length),land:.15+random()*.7}
}
// Degrees to turn the wheel clockwise so the picked slice stops under the pointer at the top.
export function spinAngle(spin:Spin,from=0,turns=0){
  const rest=360-(spin.pick+spin.land)*360/spin.names.length;
  return Math.ceil(from/360)*360+turns*360+rest
}
export function parseRoom(pathname:string,search:string){
  const qs=new URLSearchParams(search).get('room')?.toUpperCase();
  if(qs)return qs;
  const last=pathname.replace(/\/+$/,'').split('/').at(-1)?.toUpperCase()||'';
  return last!=='EMPIRE'&&/^[A-Z2-9]{6}$/.test(last)?last:''
}
