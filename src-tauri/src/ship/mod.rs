//! Ship: a project's release as one card. The recipe (`.lantern/ship.json`, checked in) says what the project's releases are made
//! of; this module reads the state of the project against it (what is on main since the last release, the draft CI built, the
//! numbers, what is installed) and runs the steps of a release one after another, with no Claude turn anywhere in it.
//!
//! Everything a run executes is fixed in the recipe the user trusted on this Mac: a model, a phone or a window can name which
//! release to ship (both, the Mac, the phone), never a command.

pub mod gitsafe;
pub mod lock;
pub mod recipe;
pub mod rules;
pub mod run;
pub mod service;
pub mod status;
