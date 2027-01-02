// Only the room coordinator holds ballots. A vote applies to a specific
// track, never to whatever happens to occupy the same slot later.
export function playbackPoll(members, notify, apply, timeout = 20000) {
  let poll;
  function publish(result) {
    const { id, votes, people, by, action, deadline, needed } = poll;
    const yes = [...votes.values()].filter(Boolean).length;
    // Send only display names and choices. Peer objects and socket IDs stay local.
    const voters = [...people].map(([key, name]) => ({
      name, choice: !votes.has(key) ? "waiting" : votes.get(key) ? "accepted" : "rejected",
    }));
    let self = 0;
    for (const [person] of people) {
      notify(person, {
        voters, self: self++, result, targetId: poll.target.trackId, kind: poll.kind,
        id, action, yes, needed, total: people.size, name: people.get(by),
        mine: person === by, voted: votes.has(person), ms: deadline - Date.now(),
      });
    }
  }
  function cancel(reason = "Vote cancelled") {
    if (!poll) return;
    clearTimeout(poll.timer);
    publish(reason);
    poll = null;
  }
  function check(room, tracks) {
    if (!poll) return;
    const current = members();
    if (current.size !== poll.people.size ||
        [...poll.people.keys()].some(p => !current.has(p)) ||
        tracks[room.index]?.trackId !== poll.source ||
        !tracks.includes(poll.target) || room.playing !== poll.playing)
      cancel();
  }
  function ask(person, d, room, tracks) {
    const people = members();
    if (poll || !people.has(person) || !Number.isInteger(d?.index) ||
        typeof d.playing !== "boolean" || !Number.isFinite(d.position)) return;
    const source = tracks[room.index], target = tracks[d.index];
    if (!target || !source || (d.target && d.target !== target.trackId)) return;
    if (people.size === 1) return apply(d);
    const toggle = source === target && room.playing !== d.playing;
    const kind = toggle ? (d.playing ? "play" : "pause") : source === target ? "seek" :
      d.index === (room.index + 1) % tracks.length ? "skip" : "switch";
    const song = target.title && target.title !== target.video && !target.title.startsWith("YouTube ·")
      ? target.title : "Track " + String(d.index + 1).padStart(2, "0");
    const action = toggle ? (d.playing ? "Play" : "Pause") :
      source === target ? "Seek to " + Math.floor(d.position / 60) + ":" +
        String(Math.floor(d.position % 60)).padStart(2, "0") :
      (kind === "skip" ? "Skip to " : "Switch to ") + song;
    poll = {
      id: crypto.randomUUID(), people, by: person, action, toggle, kind,
      source: source.trackId, target, playing: room.playing, data: { ...d },
      needed: Math.floor(people.size / 2) + 1, votes: new Map([[person, true]]),
      deadline: Date.now() + timeout,
      timer: setTimeout(() => cancel("Vote expired"), timeout),
    };
    poll.timer.unref?.();
    publish();
  }
  function vote(person, ballot, room, tracks) {
    check(room, tracks);
    if (!poll || ballot?.id !== poll.id || !poll.people.has(person) ||
        poll.votes.has(person) || typeof ballot.accept !== "boolean") return;
    if (Date.now() >= poll.deadline) return cancel("Vote expired");
    poll.votes.set(person, ballot.accept);
    const yes = [...poll.votes.values()].filter(Boolean).length;
    if (yes >= poll.needed) {
      const d = poll.data;
      d.index = tracks.indexOf(poll.target);
      // Pause at approval time, without rewinding through the vote.
      if (poll.toggle) d.position = room.position +
        (room.playing && !room.waiting ? (Date.now() - room.at) / 1000 : 0);
      cancel("Vote passed");
      apply(d);
    } else if (yes + poll.people.size - poll.votes.size < poll.needed)
      cancel("Vote rejected");
    else publish();
  }
  return { ask, vote, check, cancel };
}
