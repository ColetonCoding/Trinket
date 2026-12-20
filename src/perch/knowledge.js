// The "What Trinket knows" window: every subject in his stash, what he was told about it,
// and a way to make him forget things that are wrong.
const $ = (id) => document.getElementById(id);
let subjects = [];
let current = null; // slug of the subject being shown
let sure = false; // "forget everything" has been pressed once and is waiting to be confirmed

const dayLabel = (day) => {
  const d = new Date(`${day}T12:00:00`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });
};

function drawList() {
  const words = $('search').value.trim().toLowerCase();
  const shown = subjects.filter((s) => !words || `${s.name} ${s.summary}`.toLowerCase().includes(words));
  const list = $('list');
  list.textContent = '';
  for (const s of shown) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    if (s.shinies) button.append('✦ ');
    if (s.favourite) {
      const star = document.createElement('span');
      star.className = 'star';
      star.textContent = '★';
      star.title = "Fits today's fascination";
      button.append(star);
    }
    button.append(s.name);
    button.setAttribute('aria-current', String(s.slug === current));
    button.addEventListener('click', () => open(s.slug));
    item.append(button);
    list.append(item);
  }
  const n = subjects.filter((s) => !s.shinies).length;
  $('count').textContent = n === 1 ? '1 subject in his stash' : `${n} subjects in his stash`;
  if (!n) $('nothing').textContent = 'His stash is empty. He files things here when someone answers his questions.';
  else if (!shown.length) $('nothing').textContent = 'Nothing in his stash matches that.';
  else $('nothing').textContent = 'Choose a subject to see what he has been told about it.';
}

function unsure() {
  sure = false;
  const s = subjects.find((x) => x.slug === current);
  $('forgetAll').className = 'danger';
  $('forgetAll').textContent = !s ? '' : s.shinies ? 'Throw away all his shinies' : `Forget everything about ${s.name}`;
  $('keep').hidden = true;
}

async function open(slug) {
  current = slug;
  const s = subjects.find((x) => x.slug === slug);
  $('subject').hidden = !s;
  $('nothing').hidden = !!s;
  drawList();
  if (!s) return;
  $('name').textContent = s.name;
  $('summary').textContent = s.summary;
  $('favourite').hidden = !s.favourite;
  unsure();
  const days = await window.knowledge.notes(slug);
  if (current !== slug) return;
  const box = $('days');
  box.textContent = '';
  $('forgetAll').hidden = s.shinies && !days.length;
  for (const d of [...days].reverse()) {
    const heading = document.createElement('h3');
    heading.textContent = `${s.shinies ? 'Given' : 'Told'} on ${dayLabel(d.day)}`;
    const list = document.createElement('ul');
    list.className = 'facts';
    for (const fact of d.facts) {
      const item = document.createElement('li');
      const words = document.createElement('span');
      words.textContent = fact;
      const forget = document.createElement('button');
      forget.className = 'forget';
      forget.textContent = s.shinies ? 'Throw away' : 'Forget this';
      forget.addEventListener('click', async () => {
        forget.disabled = true;
        await window.knowledge.forget({ slug, day: d.day, fact });
        await load(slug);
      });
      item.append(words, forget);
      list.append(item);
    }
    box.append(heading, list);
  }
}

// Today's fascination, and how much he likes everyone in the flock (everyone may see these).
function likeBar(name, like) {
  const box = document.createElement('span');
  box.className = 'like';
  const heart = document.createElement('span');
  heart.className = 'heart';
  heart.textContent = '♥';
  const bar = document.createElement('span');
  bar.className = 'bar';
  for (let i = 0; i < 10; i++) {
    const cell = document.createElement('i');
    if (like >= (i + 1) * 10 - 5) cell.className = 'on';
    bar.append(cell);
  }
  box.append(name, heart, bar, String(like));
  box.title = `He likes ${name}: ${like} of 100`;
  return box;
}

async function drawFlock() {
  const flock = await window.knowledge.flock();
  if (!flock) return;
  const today = $('today');
  today.hidden = !flock.fascination;
  today.textContent = '';
  if (flock.fascination) today.append('Today he is fascinated by ', Object.assign(document.createElement('b'), { textContent: flock.fascination }));
  const likes = $('likes');
  likes.textContent = '';
  const everyone = [...(flock.me && Number.isFinite(flock.me.like) ? [{ name: `${flock.me.name} (you)`, like: flock.me.like }] : []), ...flock.people.filter((p) => Number.isFinite(p.like))];
  for (const p of everyone) likes.append(likeBar(p.name, p.like));
}

async function load(keep) {
  drawFlock();
  subjects = (await window.knowledge.list()) || [];
  open(subjects.some((s) => s.slug === keep) ? keep : null);
}

$('search').addEventListener('input', drawList);
$('keep').addEventListener('click', unsure);
$('forgetAll').addEventListener('click', async () => {
  if (!sure) {
    // Asked once: show what will happen and wait for a second press.
    sure = true;
    $('forgetAll').className = 'danger sure';
    $('forgetAll').textContent = current === '~shinies' ? 'Yes, throw them all away' : 'Yes, forget all of it';
    $('keep').hidden = false;
    return;
  }
  await window.knowledge.forget({ slug: current });
  await load(current === '~shinies' ? current : null);
});
window.addEventListener('focus', () => load(current));

load(null);
