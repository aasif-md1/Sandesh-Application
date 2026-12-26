export const choices = [
  '❤️','👍','😂','😮','😢','🙏','🔥','😍','👏','🥰','🤣','😁',
  '🤔','🎉','🫶','😎','🥹','💯','👌','👀','🤝','👎','😡','😅',
  '✨','🤗','🥳','😴','🤯','🫡','💔','💚','💙','💜','🖤','🤍'
];
export const undo = 'remove';
export const isReaction = text => text===undo || choices.includes(text);

// One entry per sender. Keep a removal as a tombstone so a delayed
// delivery cannot put an old reaction back on a message.
export function mergeReaction(map,from,text,at,id) {
  if (!isReaction(text) || !Number.isFinite(Date.parse(at))) return map;
  const order=new Date(at).toISOString()+id;
  if (map[from]?.order>=order) return map;
  return {...map,[from]:{emoji:text===undo ? null : text,order}};
}
