const FORMAT = 1;
const STEMS = { voice: "vocals", piano: "piano", guide: "guide" };
const LABELS = { film: { withSinger: "videoVocals", withoutSinger: "videoKaraoke" }, sound: { withSinger: "musicVocals", withoutSinger: "musicKaraoke" } };

const beside = (address) => (path) => new URL(path, address).href;

const known = (data) => {
  if (!(data.format <= FORMAT)) throw new Error(`the songs are in format ${data.format}, this page reads ${FORMAT}`);
  return data;
};

export function readList(data, address) {
  const from = beside(address);
  return known(data).songs.map((song) => ({ ...song, data: from(song.data), picture: from(song.picture) }));
}

export function readSong(data, address) {
  const from = beside(address);
  const tracks = {};
  let piece;
  for (const track of known(data).tracks) {
    const stem = STEMS[track.content];
    if (!stem || track.type !== "audio/mpeg") continue;
    tracks[`${track.speed} ${track.key}`] ??= {};
    tracks[`${track.speed} ${track.key}`][stem] = track.pieces.map((each) => from(each.address));
    piece ??= rhythmOf(track);
  }
  return {
    ...data,
    tracks,
    piece,
    stems: Object.values(STEMS).filter((stem) => tracks["normal original"][stem]),
    pictures: Object.fromEntries(Object.entries(data.pictures).map(([name, picture]) => [name, { ...picture, address: from(picture.address) }])),
    downloads: data.files.filter((file) => LABELS[file.kind]?.[file.content]).map((file) => ({ ...file, label: LABELS[file.kind][file.content], address: from(file.address) })),
  };
}

const rhythmOf = ({ pieces: [first, second], sampleRate }) => {
  if (!second) return { seconds: first.samples / sampleRate, overlap: 0 };
  const overlap = (first.samples - second.from) / 2;
  return { seconds: (first.samples - overlap) / sampleRate, overlap: overlap / sampleRate };
};
