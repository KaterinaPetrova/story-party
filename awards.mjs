// Record totals only. Once a card closes, no incorrect guess is linked to a voter.
export function recordRound(room, authorId) {
  const { votes } = room.round;
  const stats = room.stats ??= Object.fromEntries(room.players.map(p => [p.id, {
    received: 0, recognized: 0, mistaken: 0, exact: 0, hits: {},
  }]));
  const author = stats[authorId];
  const counts = new Map();
  let total = 0, correct = 0;
  for (const [voter, choice] of Object.entries(votes)) {
    if (voter === authorId) continue;
    total++;
    counts.set(choice, (counts.get(choice) ?? 0) + 1);
    if (choice === authorId) {
      correct++;
      const { hits } = stats[voter];
      hits[authorId] = (hits[authorId] ?? 0) + 1;
    } else {
      stats[choice].mistaken++;
    }
  }
  author.received += total;
  author.recognized += correct;
  if (!total) return;
  const top = Math.max(...counts.values());
  const leaders = [...counts.keys()].filter(id => counts.get(id) === top);
  const prediction = votes[authorId];
  if (typeof prediction === 'string') {
    // Predict the single most popular name, including the author's own.
    if (leaders.length > 1) room.round.predictionTie = true;
    else if (leaders[0] === prediction) {
      room.round.predictionAwarded = true;
      author.exact++;
    }
  } else if (prediction === correct) {
    // Numeric forecasts already saved by an earlier release count for the
    // nomination only. They never earned points.
    author.exact++;
  }
  // The suspense scene still needs a strict majority, unlike a prediction.
  if (leaders[0] !== authorId && top >= 2 && top * 2 > total) {
    return { playerId: leaders[0], count: top, total };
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
