// Only these assets and validated local images may supply a wallpaper URL.
const scene = (id, name, strength, night, position = 'center') => ({
  id, name, strength, night, position,
  art: 'url("/walls/' + id + '.webp")',
  thumbnail: 'url("/walls/' + id + '-thumb.webp")'
});

function blend(id, name, colors, nightColors, shape) {
  const art = palette => {
    const [a, b, c, d] = palette.split(' ');
    return 'url("/walls/grain.svg"), ' + shape(a, b, c, d);
  };
  return { id, name, strength: 90, art: art(colors), dark: art(nightColors), grain: true };
}

const solid = (id, name, light, dark) => ({
  id, name, strength: 100, color: light, darkColor: dark
});

function doodle(id, name, paper, nightPaper) {
  return {
    id, name, paper, nightPaper, strength: 32, night: 1.12,
    art: 'url("/walls/' + id + '.svg")'
  };
}

export const groups = {
  Scenes: [
    scene('mist', 'Monsoon', 78, .57),
    scene('apricot', 'Last train', 86, .60, '68% 76%'),
    scene('coast', 'Sea foam', 76, .55),
    scene('moon', 'Moonrise', 97, .94, '63% 42%'),
  ],
  Doodles: [
    doodle('chai', 'Chai time', '#fbf2e3', '#231e1b'),
    doodle('trip', 'Day trip', '#e9f5ee', '#10231f'),
    doodle('orbit', 'Orbit', '#f0effc', '#1b192b'),
    doodle('petals', 'In bloom', '#fcf0f2', '#2b1c25'),
  ],
  Gradients: [
    blend('silk', 'Sage', '#fff6dc #b2d9c4 #72aeab #578596', '#32493e #284843 #133733 #0b202b',
      (a,b,c,d) => `radial-gradient(ellipse 110% 72% at 83% -10%, ${a} 8%, transparent 90%),
        radial-gradient(ellipse 95% 88% at 85% 112%, ${d}, transparent 85%),
        linear-gradient(130deg, ${b} 27%, ${c} 74%, ${a})`),
    blend('bloom', 'Blush', '#ffedc6 #ffb494 #d991ac #997eaf', '#694340 #553341 #3e2c42 #211d36',
      (a,b,c,d) => `radial-gradient(ellipse 90% 65% at 0% 90%, ${a}, transparent 91%),
        radial-gradient(ellipse 97% 80% at 92% 110%, ${d} 10%, transparent 88%),
        linear-gradient(135deg, ${c}, ${b} 43%, ${a})`),
    blend('haze', 'Wisteria', '#ffe2e1 #c7b0ea #86abdd #596cb3', '#543753 #392958 #2d3863 #142343',
      (a,b,c,d) => `radial-gradient(ellipse 98% 70% at 78% 0%, ${a}, transparent 95%),
        radial-gradient(ellipse 80% 65% at 0% 100%, ${d}, transparent 94%),
        linear-gradient(26deg, ${b}, ${c} 34%, ${b} 72%)`),
    blend('ink', 'Deep sea', '#079d99 #176482 #24294f #11192d', '#0b555b #11445c #211d3c #0c1123',
      (a,b,c,d) => `radial-gradient(ellipse 75% 95% at 110% 65%, ${b}, transparent 86%),
        radial-gradient(ellipse 100% 63% at 0% 6%, ${a}, transparent 84%),
        linear-gradient(149deg, ${b}, ${d} 55%, ${c})`),
  ],
  Solids: [
    solid('minimal', 'Plain', 'var(--bg)', 'var(--bg)'),
    solid('oat', 'Oat', '#efe2ce', '#302a23'),
    solid('petal', 'Petal', '#f7dad6', '#3b262b'),
    solid('lilac', 'Lilac', '#e2ddf3', '#292439'),
    solid('sky', 'Sky', '#d2e4f1', '#1e3041'),
    solid('mint', 'Mint', '#cde5df', '#133632'),
    solid('stone', 'Stone', '#d6d9dc', '#24282d'),
    solid('onyx', 'Onyx', '#191d24', '#07080b'),
  ],
};
const designs = new Map(Object.values(groups).flat().map(item => [item.id, item]));
const replacements = new Map([
  ['doodle', 'mist'], ['emerald', 'coast'], ['midnight', 'moon'], ['cyber', 'ink'],
  ['sunset', 'apricot'], ['jaipur', 'bloom'], ['tide', 'silk']
]);

export function selection({ wallpaper, wallStrength, customWallpaper }) {
  const valid = wallpaper === 'custom' && typeof customWallpaper === 'string' && customWallpaper.length <= 2700000 &&
    /^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(customWallpaper);
  const design = valid
    ? { id: 'custom', name: 'Your photo', art: 'url("' + customWallpaper + '")', strength: 78, night: .64 }
    : designs.get(replacements.get(wallpaper) || wallpaper) || designs.get('mist');
  const strength = Number.isFinite(wallStrength) && !design.color
    ? Math.min(100, Math.max(5, wallStrength)) : design.strength;
  return { ...design, strength, photo: valid ? customWallpaper : '' };
}

export function surface(item, swatch = false) {
  const tile = !!item.paper;
  const amount = swatch ? (tile ? 76 : 100) : item.strength;
  const art = swatch && item.thumbnail ? item.thumbnail : item.art || 'none';
  return {
    '--wall-position': item.position || 'center',
    '--wall-art': art,
    '--wall-dark-art': item.dark || art,
    '--wall-color': item.paper || item.color || 'var(--bg)',
    '--wall-dark-color': item.nightPaper || item.darkColor || 'var(--bg)',
    '--wall-alpha': amount + '%',
    '--wall-dark-alpha': Math.min(100, amount * (swatch ? 1 : item.night ?? 1)) + '%',
    '--wall-size': tile ? (swatch ? '150px 150px' : '256px 256px') : item.grain ? '180px 180px, cover, cover, cover' : 'cover',
    '--wall-repeat': tile ? 'repeat' : item.grain ? 'repeat, no-repeat, no-repeat, no-repeat' : 'no-repeat',
  };
}

export const wallStyle = settings => surface(selection(settings));
