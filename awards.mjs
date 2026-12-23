// Record totals only. Once a card closes, no incorrect guess is linked to a voter.
export function recordRound(room, authorId) {
  const { votes } = room.round;
  const stats = room.stats ??= Object.fromEntries(room.players.map(p => [p.id, {
    received: 0, recognized: 0, mistaken: 0, exact: 0, hits: {},
  }]));
  const author = stats[authorId];
  const wrong = new Map();
  let total = 0, correct = 0;
  for (const [voter, choice] of Object.entries(votes)) {
    if (voter === authorId) continue;
    total++;
    if (choice === authorId) {
      correct++;
      const { hits } = stats[voter];
      hits[authorId] = (hits[authorId] ?? 0) + 1;
    } else {
      stats[choice].mistaken++;
      wrong.set(choice, (wrong.get(choice) ?? 0) + 1);
    }
  }
  author.received += total;
  author.recognized += correct;
  if (total && votes[authorId] === correct) author.exact++;
  for (const [playerId, count] of wrong) {
    if (count >= 2 && count * 2 > total) return { playerId, count, total };
  }
}

// Keep ties instead of using the order in which people joined the room.
export function awards(room) {
  if (!room.stats) return [];
  const list = [];
  const players = room.players.map(({ id }) => ({ id, ...room.stats[id] }));
  function best(kind, entries, value, low = false) {
    if (!entries.length) return;
    const scores = entries.map(value);
    const top = low ? Math.min(...scores) : Math.max(...scores);
    if (!top && !low) return;
    const ids = entries.filter((_, i) => scores[i] === top).map(p => p.id);
    list.push({ kind, ids, value: top });
  }
  best('detective', players, p => Object.values(p.hits).reduce((a, b) => a + b, 0));
  const heard = players.filter(p => p.received > 0);
  const rate = p => p.recognized / p.received;
  // Don't call the same people both inscrutable and easy to recognize.
  if (heard.some(p => rate(p) !== rate(heard[0]))) {
    best('mystery', heard, rate, true);
    best('book', heard, rate);
  } else if (heard.length && rate(heard[0]) === 0) {
    best('mystery', heard, rate, true);
  } else if (heard.length && rate(heard[0]) === 1) {
    best('book', heard, rate);
  }
  best('oracle', players, p => p.exact);

  // The weaker direction decides how often recognition was mutual.
  // Break ties by the pair's combined hits, never by scores or stakes.
  let mutual = 0, sum = 0, pairs = [];
  for (const [i, a] of players.entries()) {
    for (const b of players.slice(i + 1)) {
      const ab = a.hits[b.id], ba = b.hits[a.id];
      if (!ab || !ba) continue;
      const min = Math.min(ab, ba), both = ab + ba;
      if (min < mutual || (min === mutual && both < sum)) continue;
      if (min > mutual || both > sum) pairs = [];
      mutual = min;
      sum = both;
      pairs.push([a.id, b.id]);
    }
  }
  if (pairs.length) list.push({ kind: 'duo', pairs, value: sum });
  best('suspect', players, p => p.mistaken);
  return list;
}
