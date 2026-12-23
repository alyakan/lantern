//! A recording of an app's screen, as an app sent it: looked at before it goes to a window or a phone, which play it. The app
//! is not trusted about it. What it is, how long it is and how large are read from the file's own boxes (ISO base media), and
//! only the one shape Lantern's recorder writes is taken: an mp4 with a single H.264 picture track, not fragmented, whose media is
//! all inside the file. A box the recorder doesn't write refuses the whole file, so nothing a player might act on goes unread.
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
/// The most pictures: 4 seconds at 60 a second is about 240.
const SAMPLES_MAX: u64 = 300;
/// The kinds of file taken. The recorder writes "mp42"; "qt  " (QuickTime, which can point at media elsewhere) is never one.
const BRANDS: [&[u8]; 3] = [b"mp42", b"isom", b"mp41"];

/// What a recording is, as its own boxes say.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Info {
    pub width: u32,
    pub height: u32,
    pub duration_ms: u32,
}

/// What is wrong with a recording, by name only, for the log: a box or a limit, never anything else of what was in the file.
/// None when there is no more to say than which box was being read.
type Fault = Option<String>;

/// A box's name as it may be written down: its four letters and nothing that isn't one.
fn name(kind: &[u8; 4]) -> String {
    kind.iter().map(|&b| if b.is_ascii_alphanumeric() || b == b' ' { b as char } else { '?' }).collect()
}

fn fault(what: &str) -> Fault {
    Some(what.to_string())
}

/// One box: its kind, and what is inside it.
type Atom<'a> = ([u8; 4], &'a [u8]);

/// The boxes of one level. A box that says it is longer than what holds it, shorter than
/// its own header, or that runs "to the end", makes the whole file no good.
fn boxes<'a>(mut data: &'a [u8], seen: &mut usize) -> Result<Vec<Atom<'a>>, Fault> {
    let mut out = Vec::new();
    while !data.is_empty() {
        *seen += 1;
        if *seen > BOXES_MAX {
            return Err(fault("limit: boxes"));
        }
        if data.len() < 8 {
            return Err(None);
        }
        let size = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
        let kind = [data[4], data[5], data[6], data[7]];
        let (header, size) = match size {
            1 => (16, u64::from_be_bytes(data.get(8..16).ok_or(None)?.try_into().map_err(|_| None)?)),
            n => (8, u64::from(n)),
        };
        let size = usize::try_from(size).map_err(|_| None)?;
        if size < header || size > data.len() {
            return Err(None);
        }
        out.push((kind, &data[header..size]));
        data = &data[size..];
    }
    Ok(out)
}

/// The one box of this kind, or an error when there is none or more than one.
fn one<'a>(boxes: &[Atom<'a>], kind: &[u8; 4]) -> Result<&'a [u8], Fault> {
    let mut found = boxes.iter().filter(|(k, _)| k == kind);
    let first = found.next().ok_or_else(|| Some(format!("no {}", name(kind))))?;
    if found.next().is_some() {
        return Err(Some(format!("two {}", name(kind))));
    }
    Ok(first.1)
}

/// Refuses a level (what holds it is `held_by`) holding anything but these, and plain padding.
fn only(boxes: &[Atom], held_by: &str, allowed: &[&[u8; 4]]) -> Result<(), Fault> {
    match boxes.iter().find(|(k, _)| !matches!(k, b"free" | b"wide" | b"skip") && !allowed.contains(&k)) {
        Some((kind, _)) => Err(Some(format!("{} in {held_by}", name(kind)))),
        None => Ok(()),
    }
}

fn be16(data: &[u8], at: usize) -> Result<u16, Fault> {
    Ok(u16::from_be_bytes(data.get(at..at + 2).ok_or(None)?.try_into().map_err(|_| None)?))
}

fn be32(data: &[u8], at: usize) -> Result<u32, Fault> {
    Ok(u32::from_be_bytes(data.get(at..at + 4).ok_or(None)?.try_into().map_err(|_| None)?))
}

fn be64(data: &[u8], at: usize) -> Result<u64, Fault> {
    Ok(u64::from_be_bytes(data.get(at..at + 8).ok_or(None)?.try_into().map_err(|_| None)?))
}

/// The time scale and length of an `mvhd` or `mdhd` (they are laid out alike), as milliseconds.
fn length_ms(header: &[u8]) -> Result<(u32, u64), Fault> {
    let (scale, duration) = match header.first() {
        Some(0) => (be32(header, 12)?, u64::from(be32(header, 16)?)),
        Some(1) => (be32(header, 20)?, be64(header, 24)?),
        _ => return Err(None),
    };
    Ok((scale, ms(duration, scale)?))
}

fn ms(units: u64, scale: u32) -> Result<u64, Fault> {
    if scale == 0 {
        return Err(None);
    }
    units.checked_mul(1000).map(|n| n / u64::from(scale)).ok_or(None)
}

fn within_length(ms: u64) -> Result<u64, Fault> {
    if ms == 0 || ms > MS_MAX {
        return Err(fault("limit: length"));
    }
    Ok(ms)
}

fn within_size(width: u32, height: u32) -> Result<(), Fault> {
    if !(SIDE_MIN..=SIDE_MAX).contains(&width) || !(SIDE_MIN..=SIDE_MAX).contains(&height) {
        return Err(fault("limit: pixel size"));
    }
    Ok(())
}

/// Looks at a recording and says what it is. One that isn't to be passed on gives the name of the box or the limit that
/// refused it.
pub fn check(data: &[u8]) -> Result<Info, String> {
    // The box being read: what is named when there is no more to say.
    let mut reading = "ftyp";
    look(data, &mut reading).map_err(|fault| fault.unwrap_or_else(|| format!("the {reading} box")))
}

fn look(data: &[u8], reading: &mut &'static str) -> Result<Info, Fault> {
    if data.len() > BYTES_MAX {
        return Err(fault("limit: bytes"));
    }
    // The first box is what kind of file it is.
    if data.get(4..8) != Some(b"ftyp".as_slice()) {
        return Err(fault("no ftyp first"));
    }
    let mut seen = 0;
    let top = boxes(data, &mut seen)?;
    only(&top, "the file", &[b"ftyp", b"moov", b"mdat"])?;
    let ftyp = one(&top, b"ftyp")?;
    // The major brand, a version, then the other kinds the file says it also is.
    let major = ftyp.get(0..4).ok_or(None)?;
    let also = ftyp.get(8..).ok_or(None)?;
    if !BRANDS.contains(&major) || also.chunks(4).any(|brand| brand == b"qt  ") {
        return Err(fault("ftyp brand"));
    }
    if !top.iter().any(|(k, _)| k == b"mdat") {
        return Err(fault("no mdat"));
    }
    *reading = "moov";
    let moov = boxes(one(&top, b"moov")?, &mut seen)?;
    // Among what is not here: `mvex` (more of the film in fragments, which these lengths say nothing about) and `rmra` (media
    // kept somewhere else).
    only(&moov, "moov", &[b"mvhd", b"trak"])?;
    let mvhd = one(&moov, b"mvhd")?;
    *reading = "mvhd";
    let (movie_scale, movie_ms) = length_ms(mvhd)?;
    within_length(movie_ms)?;
    *reading = "trak";
    let trak = boxes(one(&moov, b"trak")?, &mut seen)?;
    only(&trak, "trak", &[b"tkhd", b"edts", b"mdia"])?;

    let tkhd = one(&trak, b"tkhd")?;
    *reading = "tkhd";
    let (length_at, size_at) = match tkhd.first() {
        Some(0) => (20, 76),
        Some(1) => (28, 88),
        _ => return Err(None),
    };
    let track_units = if tkhd[0] == 0 { u64::from(be32(tkhd, length_at)?) } else { be64(tkhd, length_at)? };
    within_length(ms(track_units, movie_scale)?)?;
    // The track's size on screen, in 16.16.
    let (shown_width, shown_height) = (be32(tkhd, size_at)? >> 16, be32(tkhd, size_at + 4)? >> 16);
    within_size(shown_width, shown_height)?;

    // An edit list plays parts of the track again: each part is held to the same length, and there are only a couple.
    *reading = "edts";
    for (_, edts) in trak.iter().filter(|(k, _)| k == b"edts") {
        let edits = boxes(edts, &mut seen)?;
        only(&edits, "edts", &[b"elst"])?;
        for (_, elst) in edits.iter().filter(|(k, _)| k == b"elst") {
            let version = *elst.first().ok_or(None)?;
            let count = be32(elst, 4)? as usize;
            if count > 2 || version > 1 {
                return Err(fault("limit: edits"));
            }
            let entry = if version == 0 { 12 } else { 20 };
            let mut total = 0u64;
            for i in 0..count {
                let at = 8 + i * entry;
                let units = if version == 0 { u64::from(be32(elst, at)?) } else { be64(elst, at)? };
                total = total.checked_add(units).ok_or(None)?;
            }
            within_length(ms(total, movie_scale)?)?;
        }
    }

    *reading = "mdia";
    let mdia = boxes(one(&trak, b"mdia")?, &mut seen)?;
    only(&mdia, "mdia", &[b"mdhd", b"hdlr", b"minf"])?;
    let mdhd = one(&mdia, b"mdhd")?;
    *reading = "mdhd";
    let (media_scale, media_ms) = length_ms(mdhd)?;
    within_length(media_ms)?;
    if one(&mdia, b"hdlr")?.get(8..12) != Some(b"vide".as_slice()) {
        return Err(fault("hdlr kind"));
    }
    *reading = "minf";
    let minf = boxes(one(&mdia, b"minf")?, &mut seen)?;
    only(&minf, "minf", &[b"vmhd", b"dinf", b"stbl"])?;
    // Where the samples are: one entry saying "in this file", with no address at all.
    *reading = "dinf";
    let dinf = boxes(one(&minf, b"dinf")?, &mut seen)?;
    only(&dinf, "dinf", &[b"dref"])?;
    let dref = one(&dinf, b"dref")?;
    *reading = "dref";
    if be32(dref, 4)? != 1 {
        return Err(fault("dref entry"));
    }
    let references = boxes(dref.get(8..).ok_or(None)?, &mut seen)?;
    let [(reference, flags)] = references.as_slice() else { return Err(fault("dref entry")) };
    if reference != b"url " || *flags != [0, 0, 0, 1] {
        return Err(fault("dref entry"));
    }
    *reading = "stbl";
    let stbl = boxes(one(&minf, b"stbl")?, &mut seen)?;
    only(&stbl, "stbl", &[b"stsd", b"stts", b"stss", b"sdtp", b"stsc", b"stsz", b"stco", b"co64", b"ctts", b"sgpd", b"sbgp"])?;

    let stsd = one(&stbl, b"stsd")?;
    *reading = "stsd";
    if be32(stsd, 4)? != 1 {
        return Err(fault("stsd entry"));
    }
    let entries = boxes(stsd.get(8..).ok_or(None)?, &mut seen)?;
    let [(kind, entry)] = entries.as_slice() else { return Err(fault("stsd entry")) };
    if kind != b"avc1" {
        return Err(Some(format!("{} in stsd", name(kind))));
    }
    *reading = "avc1";
    // Its data is the one reference above.
    if be16(entry, 6)? != 1 {
        return Err(fault("avc1 data reference"));
    }
    let beside = boxes(entry.get(78..).ok_or(None)?, &mut seen)?;
    only(&beside, "avc1", &[b"avcC", b"colr", b"pasp", b"fiel", b"chrm", b"btrt", b"clap"])?;
    one(&beside, b"avcC")?;
    let (width, height) = (u32::from(be16(entry, 24)?), u32::from(be16(entry, 26)?));
    within_size(width, height)?;

    // The samples' own times, which are what is played.
    let stts = one(&stbl, b"stts")?;
    *reading = "stts";
    let count = be32(stts, 4)? as usize;
    if count > (stts.len().saturating_sub(8)) / 8 {
        return Err(None);
    }
    let (mut units, mut total) = (0u64, 0u64);
    for i in 0..count {
        let (samples, delta) = (be32(stts, 8 + i * 8)?, be32(stts, 12 + i * 8)?);
        // A sample that takes no time costs nothing by the clock, however many there are.
        if samples == 0 || delta == 0 {
            return Err(None);
        }
        total = total.checked_add(u64::from(samples)).filter(|t| *t <= SAMPLES_MAX).ok_or_else(|| fault("limit: samples"))?;
        units = units.checked_add(u64::from(samples) * u64::from(delta)).ok_or(None)?;
    }
    within_length(ms(units, media_scale)?)?;
    // The sizes' table speaks of the same samples: one size for all of them, or one each.
    let stsz = one(&stbl, b"stsz")?;
    *reading = "stsz";
    let each = if be32(stsz, 4)? == 0 { 4 } else { 0 };
    if u64::from(be32(stsz, 8)?) != total || stsz.len() as u64 != 12 + each * total {
        return Err(fault("stsz count"));
    }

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
        pub also: [u8; 4],
        /// The data reference's one entry, box and all.
        pub reference: Vec<u8>,
        /// How many samples the times and the sizes table say there are, each `samples_ms` long.
        pub samples: u32,
        pub sizes: u32,
        pub extra_mdia: Vec<u8>,
        pub extra_minf: Vec<u8>,
        pub extra_stbl: Vec<u8>,
        pub extra_entry: Vec<u8>,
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
            Made { brand: *b"isom", movie_ms: 1200, track_ms: 1200, media_ms: 1200, samples_ms: 1200, width: 414, height: 900, coded: (414, 900), codec: *b"avc1", handler: *b"vide", extra_top: Vec::new(), extra_moov: Vec::new(), extra_trak: Vec::new(), mdat: 16, also: *b"mp41", reference: boxed(b"url ", &words(&[1])), samples: 1, sizes: 1, extra_mdia: Vec::new(), extra_minf: Vec::new(), extra_stbl: Vec::new(), extra_entry: Vec::new() }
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
            entry[6..8].copy_from_slice(&1u16.to_be_bytes());
            entry.extend(boxed(b"avcC", &[1, 100, 0, 31]));
            entry.extend(self.extra_entry.clone());
            let mut stsd = words(&[0, 1]);
            stsd.extend(boxed(&self.codec, &entry));
            let mut stsz = words(&[0, 0, self.sizes]);
            stsz.extend(words(&vec![1; self.sizes as usize]));
            let stbl = [boxed(b"stsd", &stsd), boxed(b"stts", &words(&[0, 1, self.samples, self.samples_ms])), boxed(b"stsz", &stsz), self.extra_stbl.clone()].concat();
            let mut dref = words(&[0, 1]);
            dref.extend(self.reference.clone());
            let minf = [boxed(b"dinf", &boxed(b"dref", &dref)), boxed(b"stbl", &stbl), self.extra_minf.clone()].concat();
            let mdia = [mdhd, boxed(b"hdlr", &hdlr), boxed(b"minf", &minf), self.extra_mdia.clone()].concat();
            let trak = [boxed(b"tkhd", &tkhd), boxed(b"mdia", &mdia), self.extra_trak.clone()].concat();
            let moov = [mvhd, boxed(b"trak", &trak), self.extra_moov.clone()].concat();
            let ftyp = [self.brand.to_vec(), words(&[0]), self.also.to_vec()].concat();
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
            assert!(refused(long).contains("length"));
        }
        assert!(refused(Made { movie_ms: 0, ..Made::default() }).contains("length"));
        for big in [Made { width: 4000, ..Made::default() }, Made { height: 961, ..Made::default() }, Made { coded: (8000, 900), ..Made::default() }, Made { width: 2, ..Made::default() }] {
            assert!(refused(big).contains("pixel size"));
        }
        assert!(refused(Made { mdat: BYTES_MAX, ..Made::default() }).contains("bytes"));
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
        assert!(refused(Made { extra_trak: boxed(b"edts", &elst), ..Made::default() }).contains("length"));
        assert!(check(&[]).is_err());
        assert!(check(b"\xff\xd8\xff\xe0 a picture").is_err());
        assert!(check(&whole[8..]).is_err(), "it must start by saying what it is");
    }

    /// A clip the recorder's own writer made (12 pictures, 64 by 128): what the checker must go on taking.
    #[test]
    fn a_real_file_from_the_apps_writer_is_taken() {
        assert_eq!(check(include_bytes!("clip_fixture.mp4")), Ok(Info { width: 64, height: 128, duration_ms: 250 }));
    }

    #[test]
    fn media_kept_anywhere_but_in_the_file_is_refused() {
        let url = |flags: u32, rest: &[u8]| boxed(b"url ", &[words(&[flags]), rest.to_vec()].concat());
        for reference in [url(0, b"http://example.com/more.mp4\0"), url(1, b"file:///etc/passwd\0"), boxed(b"urn ", &words(&[1])), boxed(b"alis", &words(&[1])), [url(1, b""), url(1, b"")].concat(), Vec::new()] {
            refused(Made { reference, ..Made::default() });
        }
    }

    #[test]
    fn a_box_the_recorder_never_writes_is_refused_wherever_it_hides() {
        let odd = || boxed(b"rmra", b"elsewhere");
        for made in [
            Made { extra_moov: odd(), ..Made::default() },
            Made { extra_trak: boxed(b"tref", b""), ..Made::default() },
            Made { extra_mdia: boxed(b"meta", b""), ..Made::default() },
            Made { extra_minf: boxed(b"hdlr", &[0; 24]), ..Made::default() },
            Made { extra_stbl: boxed(b"stz2", &[0; 12]), ..Made::default() },
            Made { extra_entry: odd(), ..Made::default() },
            Made { extra_top: boxed(b"uuid", &[0; 16]), ..Made::default() },
        ] {
            refused(made);
        }
        // What it does write beside the picture is taken.
        for kind in [b"colr", b"pasp", b"fiel", b"chrm"] {
            assert!(check(&Made { extra_entry: boxed(kind, &[0; 4]), ..Made::default() }.bytes()).is_ok());
        }
        for kind in [b"stss", b"sdtp", b"stsc", b"stco"] {
            assert!(check(&Made { extra_stbl: boxed(kind, &[0; 8]), ..Made::default() }.bytes()).is_ok());
        }
    }

    /// What the Mac logs when a device's recording differs: which box or limit, and nothing of what was in the file.
    #[test]
    fn a_refusal_names_the_box_or_the_limit_and_nothing_else_of_the_file() {
        assert_eq!(refused(Made { extra_moov: boxed(b"udta", b"made on somebody's phone"), ..Made::default() }), "udta in moov");
        assert_eq!(refused(Made { extra_stbl: boxed(b"cslg", &[0; 24]), ..Made::default() }), "cslg in stbl");
        assert_eq!(refused(Made { extra_top: boxed(b"\n\x1b[m", b""), ..Made::default() }), "???m in the file");
        assert_eq!(refused(Made { brand: *b"qt  ", ..Made::default() }), "ftyp brand");
        assert_eq!(refused(Made { movie_ms: 60_000, ..Made::default() }), "limit: length");
        assert_eq!(refused(Made { width: 4000, ..Made::default() }), "limit: pixel size");
        assert_eq!(refused(Made { mdat: BYTES_MAX, ..Made::default() }), "limit: bytes");
        assert_eq!(refused(Made { samples: 301, sizes: 301, samples_ms: 1, ..Made::default() }), "limit: samples");
        // A box too short for what is read from it is named too.
        assert_eq!(refused(Made { extra_trak: boxed(b"edts", &boxed(b"elst", b"")), ..Made::default() }), "the edts box");
    }

    #[test]
    fn a_quicktime_file_is_refused() {
        refused(Made { brand: *b"qt  ", ..Made::default() });
        refused(Made { also: *b"qt  ", ..Made::default() });
        refused(Made { brand: *b"3gp5", ..Made::default() });
    }

    #[test]
    fn samples_are_few_each_takes_time_and_both_tables_agree() {
        assert!(check(&Made { samples: 300, sizes: 300, samples_ms: 4, ..Made::default() }.bytes()).is_ok());
        refused(Made { samples: 301, sizes: 301, samples_ms: 4, ..Made::default() });
        // A million samples of no length cost nothing by the clock and everything to a player.
        refused(Made { samples: 1_000_000, samples_ms: 0, sizes: 1, ..Made::default() });
        refused(Made { samples: 2, sizes: 2, samples_ms: 0, ..Made::default() });
        refused(Made { samples: 4, sizes: 3, samples_ms: 300, ..Made::default() });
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
