import emojiRegex from 'emoji-regex';

export const choices = ['❤️','👍','😂','😮','😢','🙏'];
export const undo = 'remove';
const emoji=emojiRegex();
// Accept precisely one complete sequence, including flags, ZWJ and skin tones.
// Keep the searchable metadata out of the encryption and startup bundles.
export const isReaction = text => text===undo || (typeof text==='string' && text.length<=32 &&
  text.match(emoji)?.[0]===text);

// One entry per sender. Keep a removal as a tombstone so a delayed
// delivery cannot put an old reaction back on a message.
export function mergeReaction(map,from,text,at,id) {
  if (!isReaction(text) || !Number.isFinite(Date.parse(at))) return map;
  const order=new Date(at).toISOString()+id;
  if (map[from]?.order>=order) return map;
  return {...map,[from]:{emoji:text===undo ? null : text,order}};
}
