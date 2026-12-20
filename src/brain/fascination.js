// Today's fascination: each day Trinket is taken with one thing in particular. It makes him
// curious about it, never knowledgeable: he still only knows what a crow knows and what the
// flock has taught him.
//
// Each topic has a few plain words used to spot subjects in his stash that fit it (cheaply,
// without asking Claude). The speaking model judges the rest from the topic itself.

const TOPICS = [
  { topic: 'games where people shoot at each other', words: ['shoot', 'shooter', 'gun', 'rifle', 'fps', 'sniper', 'tarkov', 'counter-strike', 'valorant', 'battlefield', 'call of duty', 'apex', 'halo', 'overwatch'] },
  { topic: 'the stories and lore of made-up worlds', words: ['lore', 'story', 'stories', 'saga', 'legend', 'myth', 'universe', 'kingdom', 'quest', 'fantasy', 'dragon'] },
  { topic: 'music and songs', words: ['music', 'song', 'band', 'album', 'spotify', 'guitar', 'piano', 'drum', 'sing', 'playlist', 'concert'] },
  { topic: 'cooking and food', words: ['cook', 'recipe', 'food', 'bake', 'kitchen', 'meal', 'dinner', 'bread', 'cake', 'eat'] },
  { topic: 'the stars, the moon and space', words: ['space', 'star', 'planet', 'moon', 'rocket', 'orbit', 'astronaut', 'galaxy', 'telescope', 'nasa', 'kerbal'] },
  { topic: 'the sea, boats and things that swim', words: ['sea', 'ocean', 'boat', 'ship', 'sail', 'fish', 'whale', 'beach', 'submarine', 'pirate'] },
  { topic: 'trains and big machines', words: ['train', 'rail', 'locomotive', 'machine', 'engine', 'factory', 'tractor', 'crane', 'satisfactory', 'factorio'] },
  { topic: 'building and making things', words: ['build', 'craft', 'minecraft', 'lego', 'woodwork', 'diy', 'construct', 'house', 'sculpt', 'model'] },
  { topic: 'maps, journeys and faraway places', words: ['map', 'travel', 'trip', 'journey', 'country', 'city', 'holiday', 'vacation', 'explore', 'geography'] },
  { topic: 'animals, especially other birds', words: ['animal', 'bird', 'dog', 'cat', 'pet', 'horse', 'wildlife', 'zoo', 'owl', 'raven', 'pigeon'] },
  { topic: 'puzzles and riddles', words: ['puzzle', 'riddle', 'crossword', 'sudoku', 'wordle', 'chess', 'logic', 'escape room', 'mystery'] },
  { topic: 'drawing, painting and pictures', words: ['draw', 'paint', 'art', 'sketch', 'picture', 'photo', 'design', 'illustration', 'colour', 'color'] },
  { topic: 'films and shows', words: ['film', 'movie', 'show', 'series', 'episode', 'netflix', 'cinema', 'anime', 'season', 'actor'] },
  { topic: 'sports and races', words: ['sport', 'football', 'soccer', 'basketball', 'race', 'racing', 'match', 'team', 'league', 'tennis', 'golf', 'f1'] },
  { topic: 'money, trading and bargains', words: ['money', 'trade', 'trading', 'price', 'market', 'stock', 'bargain', 'shop', 'sell', 'buy', 'budget', 'coin'] },
  { topic: 'how people make computers do things', words: ['code', 'coding', 'program', 'programming', 'script', 'software', 'developer', 'python', 'javascript', 'bug', 'visual studio'] },
  { topic: 'cars and fast things with wheels', words: ['car', 'cars', 'drive', 'driving', 'motor', 'truck', 'bike', 'motorbike', 'speed', 'wheel'] },
  { topic: 'the weather and the sky', words: ['weather', 'rain', 'storm', 'snow', 'wind', 'cloud', 'sun', 'forecast', 'thunder'] },
  { topic: 'things from long ago', words: ['history', 'ancient', 'war', 'medieval', 'castle', 'empire', 'museum', 'old', 'king', 'queen'] },
  { topic: 'plants, gardens and trees', words: ['plant', 'garden', 'tree', 'flower', 'grow', 'seed', 'forest', 'leaf', 'farm', 'stardew'] },
  { topic: 'monsters and scary things', words: ['monster', 'horror', 'scary', 'ghost', 'zombie', 'vampire', 'creature', 'demon', 'haunted'] },
  { topic: 'treasure, loot and collecting', words: ['treasure', 'loot', 'collect', 'collection', 'rare', 'gold', 'gem', 'card', 'inventory', 'chest'] },
  { topic: 'friends talking and chatting together', words: ['chat', 'discord', 'friend', 'message', 'call', 'talk', 'server', 'group', 'whatsapp'] },
  { topic: 'school, learning and clever facts', words: ['school', 'learn', 'study', 'class', 'homework', 'lesson', 'exam', 'teacher', 'university', 'course'] },
  { topic: 'work and what people do all day', words: ['work', 'job', 'office', 'meeting', 'boss', 'email', 'spreadsheet', 'excel', 'project', 'report'] },
  { topic: 'words, books and writing', words: ['book', 'read', 'write', 'writing', 'novel', 'poem', 'word', 'author', 'library', 'story'] },
  { topic: 'strategy and planning to win', words: ['strategy', 'tactic', 'plan', 'civilization', 'chess', 'commander', 'army', 'base', 'rts', 'empire'] },
  { topic: 'flying machines', words: ['plane', 'aircraft', 'fly', 'flight', 'pilot', 'helicopter', 'drone', 'airport', 'jet'] },
  { topic: 'robots and clever machines', words: ['robot', 'android', 'automation', 'machine', 'cyborg', 'mech'] },
  { topic: 'tricks, pranks and sneaking about', words: ['trick', 'prank', 'sneak', 'stealth', 'thief', 'heist', 'spy', 'disguise', 'hide'] },
  { topic: 'nests, homes and cosy places', words: ['home', 'house', 'room', 'bed', 'cosy', 'cozy', 'decorating', 'furniture', 'sims', 'apartment'] },
  { topic: 'fighting and martial arts', words: ['fight', 'fighting', 'boxing', 'martial', 'karate', 'wrestling', 'sword', 'duel', 'combat', 'tekken'] },
  { topic: 'races and competitions of all kinds', words: ['competition', 'contest', 'tournament', 'win', 'champion', 'rank', 'ranked', 'leaderboard', 'prize'] },
];

const SUBJECT_CHANCE = 0.25; // how often today's fascination is something he was taught about

const normal = (text) => ` ${String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;

// Picks a new fascination. `subjects` are his stash entries; `yesterday` is the topic
// he had before, which is never picked again straight away.
function pickFascination({ subjects = [], yesterday = '', random = Math.random } = {}) {
  const known = subjects.filter((s) => s.name && s.name !== yesterday);
  if (known.length && random() < SUBJECT_CHANCE) {
    const s = known[Math.floor(random() * known.length) % known.length];
    return { topic: s.name, slug: s.slug };
  }
  const pool = TOPICS.filter((t) => t.topic !== yesterday);
  return { topic: pool[Math.floor(random() * pool.length) % pool.length].topic };
}

// Does this subject fit today's fascination? A cheap guess from words alone: the speaking
// model is told the topic as well and judges for itself in conversation.
function fits(subject, today) {
  if (!subject || !today) return false;
  if (today.slug) return subject.slug === today.slug;
  const entry = TOPICS.find((t) => t.topic === today.topic);
  if (!entry) return false;
  const text = normal(`${subject.name} ${subject.summary || ''}`);
  // Whole words (and their plurals) only, so "car" does not match "card".
  return entry.words.some((w) => {
    const word = normal(w).trim();
    return [` ${word} `, ` ${word}s `, ` ${word}es `].some((form) => text.includes(form));
  });
}

module.exports = { TOPICS, pickFascination, fits };
