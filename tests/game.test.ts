import{describe,it,expect}from'vitest';import{capture,captureEntry,undoCapture,parseRoom,remainingMs,spinAngle,spinWheel,winner,type Player}from'../src/game';const p=(id:string,members:string[]=[]):Player=>({id,name:id,submitted:true,leaderId:id,members,eliminated:false});describe('game rules',()=>{it('moves a full empire on capture',()=>{const out=capture({a:p('a'),b:p('b',['c']),c:{...p('c'),eliminated:true,leaderId:'b'}},'a','b');expect(out.a.members).toEqual(['b','c']);expect(out.b.eliminated).toBe(true);expect(out.c.leaderId).toBe('a')});it('finds the final leader',()=>{const out=capture({a:p('a'),b:p('b')},'a','b');expect(winner(out)?.id).toBe('a')});it('never returns a negative timer',()=>expect(remainingMs(100,200)).toBe(0));it('reads clean room paths',()=>expect(parseRoom('/empire/AB234C','')).toBe('AB234C'));it('reads query fallback',()=>expect(parseRoom('/empire/','?room=ZX987Y')).toBe('ZX987Y'))})
describe('undo',()=>{
  const start=()=>({a:p('a'),b:p('b'),c:p('c'),d:p('d')});
  it('restores the board exactly, one capture at a time',()=>{
    const s0=start(),e1=captureEntry(s0,'b','c'),s1=capture(s0,'b','c'),e2=captureEntry(s1,'a','b'),s2=capture(s1,'a','b');
    expect(undoCapture(s2,e2)).toEqual(s1);
    expect(undoCapture(s1,e1)).toEqual(s0)
  });
  it('reopens a finished game',()=>{
    const s0={a:p('a'),b:p('b')},out=capture(s0,'a','b');
    expect(winner(undoCapture(out,captureEntry(s0,'a','b')))).toBeNull()
  });
  it('survives players who left and lists the database dropped when empty',()=>{
    const s0=start(),out=capture(s0,'a','b') as Record<string,Player>;delete out.a;
    const back=undoCapture(out,{by:'a',target:'b'} as never);
    expect(back.b.eliminated).toBe(false);expect(back.a).toBeUndefined()
  })
});

describe('first player wheel',()=>{
  it('always stops with the picked name under the pointer',()=>{
    const names=['a','b','c','d','e'];let from=0;
    for(let i=0;i<200;i++){
      const spin=spinWheel(names),to=spinAngle(spin,from,5);
      expect(to-from).toBeGreaterThanOrEqual(5*360);
      const under=((360-to%360)%360)/360*names.length;
      expect(Math.floor(under)).toBe(spin.pick);
      from=to
    }
  });
  it('can pick everyone',()=>{
    const picks=new Set(Array.from({length:300},()=>spinWheel(['a','b','c']).pick));
    expect([...picks].sort()).toEqual([0,1,2])
  })
});
