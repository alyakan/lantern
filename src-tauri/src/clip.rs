//! A recording of an app's screen, as an app sent it: looked at before it goes to a window or a phone, which play it. The app
//! is not trusted about it. What it is, how long it is and how large are read from the file's own boxes (ISO base media), and
//! only the one shape Lantern's recorder writes is taken: an mp4 with a single H.264 picture track, not fragmented.
//!
//! The pixel size is what the container says (the track and its sample entry). The H.264 stream inside is not decoded here; the
//! player's decoder is the one that reads it.

/// The most bytes a recording may be, decoded.
pub const BYTES_MAX: usize = 1_500_000;
/// The longest a recording may play: the app stops at 4 seconds, with a little room for its last picture.
pub const MS_MAX: u64 = 4_500;
/// The longest side a recording may have, in pixels (the app records at 900).
pub const SIDE_MAX: u32 = 960;
const SIDE_MIN: u32 = 16;
/// The most boxes looked at, so a file of nothing but tiny ones is not walked for long.
const BOXES_MAX: usize = 256;

/// What a recording is, as its own boxes say.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Info {
    pub width: u32,
    pub height: u32,
    pub duration_ms: u32,
}

const BAD: &str = "The app's recording wasn't a video Lantern takes.";

/// One box: its kind, and what is inside it.
type Atom<'a> = ([u8; 4], &'a [u8]);

/// The boxes of one level. A box that says it is longer than what holds it, shorter than
/// its own header, or that runs "to the end", makes the whole file no good.
fn boxes<'a>(mut data: &'a [u8], seen: &mut usize) -> Result<Vec<Atom<'a>>, String> {
    let mut out = Vec::new();
    while !data.is_empty() {
        *seen += 1;
        if *seen > BOXES_MAX || data.len() < 8 {
            return Err(BAD.into());
        }
        let size = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
        let kind = [data[4], data[5], data[6], data[7]];
        let (header, size) = match size {
            1 => (16, u64::from_be_bytes(data.get(8..16).ok_or(BAD)?.try_into().map_err(|_| BAD)?)),
            n => (8, u64::from(n)),
        };
        let size = usize::try_from(size).map_err(|_| BAD)?;
        if size < header || size > data.len() {
            return Err(BAD.into());
        }
        out.push((kind, &data[header..size]));
        data = &data[size..];
    }
    Ok(out)
}

/// The one box of this kind, or an error when there is none or more than one.
fn one<'a>(boxes: &[Atom<'a>], kind: &[u8; 4]) -> Result<&'a [u8], String> {
    let mut found = boxes.iter().filter(|(k, _)| k == kind);
    let first = found.next().ok_or(BAD)?;
    if found.next().is_some() {
        return Err(BAD.into());
    }
    Ok(first.1)
}

fn be16(data: &[u8], at: usize) -> Result<u16, String> {
    Ok(u16::from_be_bytes(data.get(at..at + 2).ok_or(BAD)?.try_into().map_err(|_| BAD)?))
}

fn be32(data: &[u8], at: usize) -> Result<u32, String> {
    Ok(u32::from_be_bytes(data.get(at..at + 4).ok_or(BAD)?.try_into().map_err(|_| BAD)?))
}

fn be64(data: &[u8], at: usize) -> Result<u64, String> {
    Ok(u64::from_be_bytes(data.get(at..at + 8).ok_or(BAD)?.try_into().map_err(|_| BAD)?))
}

/// The time scale and length of an `mvhd` or `mdhd` (they are laid out alike), as milliseconds.
fn length_ms(header: &[u8]) -> Result<(u32, u64), String> {
    let (scale, duration) = match header.first() {
        Some(0) => (be32(header, 12)?, u64::from(be32(header, 16)?)),
        Some(1) => (be32(header, 20)?, be64(header, 24)?),
        _ => return Err(BAD.into()),
    };
    Ok((scale, ms(duration, scale)?))
}

fn ms(units: u64, scale: u32) -> Result<u64, String> {
    if scale == 0 {
        return Err(BAD.into());
    }
    units.checked_mul(1000).map(|n| n / u64::from(scale)).ok_or_else(|| BAD.into())
}

fn within_length(ms: u64) -> Result<u64, String> {
    if ms == 0 || ms > MS_MAX {
        return Err("The app's recording was too long.".into());
    }
    Ok(ms)
}

fn within_size(width: u32, height: u32) -> Result<(), String> {
    if !(SIDE_MIN..=SIDE_MAX).contains(&width) || !(SIDE_MIN..=SIDE_MAX).contains(&height) {
        return Err("The app's recording was too large.".into());
    }
    Ok(())
}

/// Looks at a recording and says what it is, or why it isn't one to pass on.
pub fn check(data: &[u8]) -> Result<Info, String> {
    if data.len() > BYTES_MAX {
        return Err("The app's recording was too large.".into());
    }
    // The first box is what kind of file it is.
    if data.get(4..8) != Some(b"ftyp".as_slice()) {
        return Err(BAD.into());
    }
    let mut seen = 0;
    let top = boxes(data, &mut seen)?;
    if top.iter().any(|(k, _)| !matches!(k, b"ftyp" | b"moov" | b"mdat" | b"free" | b"wide" | b"skip" | b"uuid")) || !top.iter().any(|(k, _)| k == b"mdat") {
        return Err(BAD.into());
    }
    let moov = boxes(one(&top, b"moov")?, &mut seen)?;
    // `mvex` would mean more of the film comes in fragments, which these lengths say nothing about.
    if moov.iter().any(|(k, _)| k == b"mvex") {
        return Err(BAD.into());
    }
    let (movie_scale, movie_ms) = length_ms(one(&moov, b"mvhd")?)?;
    within_length(movie_ms)?;
    let trak = boxes(one(&moov, b"trak")?, &mut seen)?;

    let tkhd = one(&trak, b"tkhd")?;
    let (length_at, size_at) = match tkhd.first() {
        Some(0) => (20, 76),
        Some(1) => (28, 88),
        _ => return Err(BAD.into()),
    };
    let track_units = if tkhd[0] == 0 { u64::from(be32(tkhd, length_at)?) } else { be64(tkhd, length_at)? };
    within_length(ms(track_units, movie_scale)?)?;
    // The track's size on screen, in 16.16.
    let (shown_width, shown_height) = (be32(tkhd, size_at)? >> 16, be32(tkhd, size_at + 4)? >> 16);
    within_size(shown_width, shown_height)?;

    // An edit list plays parts of the track again: each part is held to the same length, and there are only a couple.
    for (_, edts) in trak.iter().filter(|(k, _)| k == b"edts") {
        for (_, elst) in boxes(edts, &mut seen)?.iter().filter(|(k, _)| k == b"elst") {
            let version = *elst.first().ok_or(BAD)?;
            let count = be32(elst, 4)? as usize;
            if count > 2 || version > 1 {
                return Err(BAD.into());
            }
            let entry = if version == 0 { 12 } else { 20 };
            let mut total = 0u64;
            for i in 0..count {
                let at = 8 + i * entry;
                let units = if version == 0 { u64::from(be32(elst, at)?) } else { be64(elst, at)? };
                total = total.checked_add(units).ok_or(BAD)?;
            }
            within_length(ms(total, movie_scale)?)?;
        }
    }

    let mdia = boxes(one(&trak, b"mdia")?, &mut seen)?;
    let (media_scale, media_ms) = length_ms(one(&mdia, b"mdhd")?)?;
    within_length(media_ms)?;
    if one(&mdia, b"hdlr")?.get(8..12) != Some(b"vide".as_slice()) {
        return Err(BAD.into());
    }
    let minf = boxes(one(&mdia, b"minf")?, &mut seen)?;
    let stbl = boxes(one(&minf, b"stbl")?, &mut seen)?;

    let stsd = one(&stbl, b"stsd")?;
    if be32(stsd, 4)? != 1 {
        return Err(BAD.into());
    }
    let entries = boxes(stsd.get(8..).ok_or(BAD)?, &mut seen)?;
    let [(kind, entry)] = entries.as_slice() else { return Err(BAD.into()) };
    if kind != b"avc1" {
        return Err(BAD.into());
    }
    let (width, height) = (u32::from(be16(entry, 24)?), u32::from(be16(entry, 26)?));
    within_size(width, height)?;

    // The samples' own times, which are what is played.
    let stts = one(&stbl, b"stts")?;
    let count = be32(stts, 4)? as usize;
    if count > (stts.len().saturating_sub(8)) / 8 {
        return Err(BAD.into());
    }
    let mut units = 0u64;
    for i in 0..count {
        let (samples, delta) = (be32(stts, 8 + i * 8)?, be32(stts, 12 + i * 8)?);
        units = units.checked_add(u64::from(samples) * u64::from(delta)).ok_or(BAD)?;
    }
    within_length(ms(units, media_scale)?)?;

    Ok(Info { width, height, duration_ms: movie_ms as u32 })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn boxed(kind: &[u8; 4], inside: &[u8]) -> Vec<u8> {
        let mut out = ((inside.len() + 8) as u32).to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(inside);
        out
    }

    fn words(words: &[u32]) -> Vec<u8> {
        words.iter().flat_map(|w| w.to_be_bytes()).collect()
    }

    /// What goes into a made-up recording: every number a check reads.
    #[derive(Clone)]
    pub(crate) struct Made {
        pub brand: [u8; 4],
        pub movie_ms: u32,
        pub track_ms: u32,
        pub media_ms: u32,
        pub samples_ms: u32,
        pub width: u32,
        pub height: u32,
        pub coded: (u16, u16),
        pub codec: [u8; 4],
        pub handler: [u8; 4],
        pub extra_top: Vec<u8>,
        pub extra_moov: Vec<u8>,
        pub extra_trak: Vec<u8>,
        pub mdat: usize,
    }

    impl Default for Made {
        fn default() -> Self {
            Made { brand: *b"isom", movie_ms: 1200, track_ms: 1200, media_ms: 1200, samples_ms: 1200, width: 414, height: 900, coded: (414, 900), codec: *b"avc1", handler: *b"vide", extra_top: Vec::new(), extra_moov: Vec::new(), extra_trak: Vec::new(), mdat: 16 }
        }
    }

    impl Made {
        pub(crate) fn bytes(&self) -> Vec<u8> {
            // Time scales of 1000, so a length is its milliseconds.
            let mvhd = boxed(b"mvhd", &words(&[0, 0, 0, 1000, self.movie_ms]));
            let mut tkhd = words(&[0, 0, 0, 1, 0, self.track_ms]);
            tkhd.resize(76, 0);
            tkhd.extend(words(&[self.width << 16, self.height << 16]));
            let mdhd = boxed(b"mdhd", &words(&[0, 0, 0, 1000, self.media_ms]));
            let mut hdlr = words(&[0, 0]);
            hdlr.extend_from_slice(&self.handler);
            hdlr.extend_from_slice(&[0; 13]);
            let mut entry = vec![0; 78];
            entry[24..26].copy_from_slice(&self.coded.0.to_be_bytes());
            entry[26..28].copy_from_slice(&self.coded.1.to_be_bytes());
            let mut stsd = words(&[0, 1]);
            stsd.extend(boxed(&self.codec, &entry));
            let stbl = [boxed(b"stsd", &stsd), boxed(b"stts", &words(&[0, 1, 1, self.samples_ms]))].concat();
            let mdia = [mdhd, boxed(b"hdlr", &hdlr), boxed(b"minf", &boxed(b"stbl", &stbl))].concat();
            let trak = [boxed(b"tkhd", &tkhd), boxed(b"mdia", &mdia), self.extra_trak.clone()].concat();
            let moov = [mvhd, boxed(b"trak", &trak), self.extra_moov.clone()].concat();
            let ftyp = [self.brand.to_vec(), words(&[0])].concat();
            [boxed(b"ftyp", &ftyp), boxed(b"moov", &moov), boxed(b"mdat", &vec![0; self.mdat]), self.extra_top.clone()].concat()
        }
    }

    fn refused(made: Made) -> String {
        check(&made.bytes()).unwrap_err()
    }

    #[test]
    fn a_short_small_h264_mp4_is_taken_and_says_what_its_boxes_say() {
        assert_eq!(check(&Made::default().bytes()), Ok(Info { width: 414, height: 900, duration_ms: 1200 }));
    }

    #[test]
    fn a_recording_over_the_caps_is_refused_whichever_box_says_so() {
        for long in [Made { movie_ms: 4_501, ..Made::default() }, Made { track_ms: 60_000, ..Made::default() }, Made { media_ms: 60_000, ..Made::default() }, Made { samples_ms: 60_000, ..Made::default() }] {
            assert!(refused(long).contains("too long"));
        }
        assert!(refused(Made { movie_ms: 0, ..Made::default() }).contains("too long"));
        for big in [Made { width: 4000, ..Made::default() }, Made { height: 961, ..Made::default() }, Made { coded: (8000, 900), ..Made::default() }, Made { width: 2, ..Made::default() }] {
            assert!(refused(big).contains("too large"));
        }
        assert!(refused(Made { mdat: BYTES_MAX, ..Made::default() }).contains("too large"));
    }

    #[test]
    fn anything_but_one_h264_picture_track_is_refused() {
        refused(Made { codec: *b"hvc1", ..Made::default() });
        refused(Made { handler: *b"soun", ..Made::default() });
        let whole = Made::default().bytes();
        let second_track = boxed(b"trak", b"");
        refused(Made { extra_moov: second_track, ..Made::default() });
        refused(Made { extra_moov: boxed(b"mvex", b""), ..Made::default() });
        refused(Made { extra_top: boxed(b"moof", b""), ..Made::default() });
        refused(Made { extra_top: boxed(b"moov", b""), ..Made::default() });
        // An edit list that would play the track over and over.
        let elst = boxed(b"elst", &words(&[0, 1, 3_600_000, 0, 1 << 16]));
        assert!(refused(Made { extra_trak: boxed(b"edts", &elst), ..Made::default() }).contains("too long"));
        assert!(check(&[]).is_err());
        assert!(check(b"\xff\xd8\xff\xe0 a picture").is_err());
        assert!(check(&whole[8..]).is_err(), "it must start by saying what it is");
    }

    #[test]
    fn a_broken_file_is_refused_and_never_read_past_its_end() {
        let whole = Made::default().bytes();
        // Cut short anywhere.
        for end in 0..whole.len() {
            assert!(check(&whole[..end]).is_err(), "cut at {end}");
        }
        // A box of no length, of a length shorter than its header, of the 64-bit kind saying far too much, and longer than what is left.
        for size in [0u32, 4, 1, u32::MAX] {
            let mut broken = whole.clone();
            let moov = broken.windows(4).position(|w| w == b"moov").unwrap() - 4;
            broken[moov..moov + 4].copy_from_slice(&size.to_be_bytes());
            assert!(check(&broken).is_err(), "size {size}");
        }
        // Every byte turned over, one at a time: some answer, never a panic.
        for i in 0..whole.len() {
            let mut turned = whole.clone();
            turned[i] ^= 0xFF;
            let _ = check(&turned);
        }
        // Nothing but tiny boxes is not walked for long.
        let tiny = boxed(b"free", b"").repeat(10_000);
        assert!(check(&[boxed(b"ftyp", b"isom"), tiny].concat()).is_err());
    }
}
