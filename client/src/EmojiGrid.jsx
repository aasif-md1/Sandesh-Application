import { useEffect, useMemo, useRef, useState } from 'react';
import { Smile, Hand, Cat, Apple, Car, Gamepad2, Lightbulb, Hash, Flag, Search, ArrowLeft } from 'lucide-react';
import data from 'emojibase-data/en/compact.json';

const groups=[
  [0,'Smileys & hearts',Smile],[1,'People & gestures',Hand],[3,'Animals & nature',Cat],
  [4,'Food & drink',Apple],[5,'Travel & places',Car],[6,'Activities',Gamepad2],
  [7,'Objects',Lightbulb],[8,'Symbols',Hash],[9,'Flags',Flag]
];
const emojis=data.filter(item=>item.group!=null && item.group!==2)
  .map(item=>({...item,keywords:[item.unicode,item.label,...(item.tags||[])].join(' ').toLowerCase()}));
const categories=new Map(groups.map(([id])=>[id,emojis.filter(item=>item.group===id)]));

export default function EmojiGrid({pick,active,mode}) {
  const [category,setCategory]=useState(0);
  const [query,setQuery]=useState('');
  const [variants,setVariants]=useState(null);
  const list=useRef();
  const hold=useRef();
  const cancel=()=>{ clearTimeout(hold.current?.timer); hold.current=null; };
  useEffect(()=>()=>cancel(),[]);
  const matches=useMemo(()=>{
    if (variants) return [variants,...variants.skins];
    const term=query.toLowerCase().trim();
    if (!term) return categories.get(category);
    const words=term.split(/\s+/);
    return emojis.flatMap(item=>{
      if (words.every(word=>item.keywords.includes(word))) return [item];
      return (item.skins||[]).filter(s=>s.unicode===term || words.every(w=>s.label.toLowerCase().includes(w)));
    });
  },[category,query,variants]);
  useEffect(()=>{list.current.scrollTop=0;},[matches]);
  function begin(e,item) {
    cancel();
    if (variants || !item.skins || e.button!==0) return;
    hold.current={x:e.clientX,y:e.clientY,timer:setTimeout(()=>{
      setVariants(item);
      cancel();
    },410)};
  }
  return <>
    <label className="emoji-search"><Search size={16}/>
      <input type="search" aria-label="Search emojis" placeholder="Search emojis" maxLength={64}
        autoComplete="off" value={query} onChange={e=>{setQuery(e.target.value);setVariants(null);}}/>
    </label>
    <div className="emoji-tabs" role="group" aria-label="Emoji categories">
      {groups.map(([id,name,Icon])=><button type="button" key={id} title={name} aria-label={name}
        aria-pressed={!variants && !query && id===category}
        onClick={()=>{setCategory(id);setQuery('');setVariants(null);}}><Icon size={18} strokeWidth={1.8}/></button>)}
    </div>
    <div className="emoji-label">{variants ?
      <button type="button" onClick={()=>setVariants(null)}><ArrowLeft size={15}/>Skin tones</button> :
      query ? 'Search results' : category===1 ? 'Hold an emoji for skin tones' : groups.find(([id])=>id===category)[1]}</div>
    <div ref={list} className="emoji-grid" onScroll={cancel}>
      {matches.map(item=>{
        const {unicode,label}=item;
        const hasTones=!variants && !!item.skins;
        return <button key={(variants?'tone-':'')+item.hexcode} type="button" title={label}
          aria-label={(active===unicode?'Remove':mode)+' '+unicode+' '+label} aria-pressed={active===unicode}
          className={hasTones?'has-tones':''}
          onPointerDown={e=>begin(e,item)} onPointerUp={cancel} onPointerCancel={cancel} onPointerLeave={cancel}
          onPointerMove={e=>{const h=hold.current;if(h && Math.hypot(e.clientX-h.x,e.clientY-h.y)>8) cancel();}}
          onContextMenu={e=>{e.preventDefault();cancel();if(hasTones)setVariants(item);}}
          onKeyDown={e=>{if(hasTones && e.key==='ArrowDown'){e.preventDefault();setVariants(item);}}}
          onClick={()=>{cancel();pick(unicode);setVariants(null);}}>{unicode}</button>;
      })}
      {!matches.length && <p>No matching emoji</p>}
    </div>
  </>;
}
