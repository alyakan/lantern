//! What a coordinator may allow of a thread's shell: quotes, pipes and lists of commands that are each allowed by themselves, and
//! reading and searching inside the thread's folder. Each form is tried inside the folder and by the ways round it.

use super::super::scope;
use serde_json::json;
use std::path::PathBuf;

/// A thread's folder (with a subfolder whose name has a space), and a folder outside it that a link in it leads to.
pub(super) struct Dirs {
    folder: tempfile::TempDir,
    outside: tempfile::TempDir,
    pub f: String,
    pub o: String,
}

impl Dirs {
    pub fn new() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        for dir in ["src", "sp ace"] {
            std::fs::create_dir_all(folder.path().join(dir)).unwrap();
        }
        for file in ["a.txt", "b.txt", "src/main.rs", "sp ace/x.txt"] {
            std::fs::write(folder.path().join(file), "one\n").unwrap();
        }
        std::fs::write(outside.path().join("secret"), "s").unwrap();
        let (f, o) = (folder.path().display().to_string(), outside.path().display().to_string());
        Dirs { folder, outside, f, o }
    }

    pub fn path(&self) -> PathBuf {
        self.folder.path().to_path_buf()
    }

    /// A link in the folder, `link`, that leads out of it.
    #[cfg(unix)]
    pub fn link_out(&self) {
        std::os::unix::fs::symlink(self.outside.path(), self.folder.path().join("link")).unwrap();
    }

    pub fn ask(&self, command: &str) -> Result<(), String> {
        scope::allowed("Bash", &json!({"command": command}), self.folder.path(), None)
    }

    /// Every command is allowed, with `{f}` standing for the folder.
    pub fn allows(&self, commands: &[&str]) {
        let refused: Vec<String> = commands.iter().filter_map(|c| {
            let command = self.fill(c);
            self.ask(&command).err().map(|why| format!("{command}: {why}"))
        }).collect();
        assert!(refused.is_empty(), "refused:\n{}", refused.join("\n"));
    }

    /// Every command is refused, with `{f}` standing for the folder and `{o}` for the one outside it.
    pub fn refuses(&self, commands: &[&str]) {
        let allowed: Vec<String> = commands.iter().map(|c| self.fill(c)).filter(|c| self.ask(c).is_ok()).collect();
        assert!(allowed.is_empty(), "allowed:\n{allowed:#?}");
    }

    fn fill(&self, command: &str) -> String {
        command.replace("{f}", &self.f).replace("{o}", &self.o)
    }
}

#[test]
fn quotes_pipes_and_lists_of_commands_that_are_each_allowed_are_allowed() {
    let d = Dirs::new();
    d.allows(&[
        "cat '{f}/sp ace/x.txt'",
        "ls \"{f}/sp ace\"",
        "cat {f}/a.txt | wc -l",
        "cat {f}/a.txt|head -n 5",
        "ls {f}/src && cat {f}/a.txt",
        "ls {f}/src; cat {f}/a.txt;",
        "cat {f}/a.txt 2>&1",
        "cat {f}/a.txt 2>/dev/null | head -n 2",
        "cat {f}/a.txt 2> /dev/null",
        "cat {f}/a.txt >/dev/null",
        " cat  {f}/a.txt ",
        "echo 'a $(id) `id` ; rm -rf ~ | sh > x'",
        "echo \"a; b | c > d & e\"",
        "echo \"a \\$(id) \\`id\\`\"",
        "echo 'two\nlines'",
        "echo ''",
        "echo done",
        "pwd",
        "which cargo git",
    ]);
}

#[test]
fn whatever_a_shell_would_do_beyond_the_words_is_refused() {
    let d = Dirs::new();
    d.refuses(&[
        // Substitution and variables, bare or in double quotes.
        "echo $(id)", "echo \"$(id)\"", "echo `id`", "echo \"`id`\"", "echo $HOME", "echo \"$HOME\"", "echo ${HOME}", "cat <(id)", "cat >(id)", "echo $'\\x41'", "cat =ls",
        // Redirection to a file, input, heredocs.
        "cat {f}/a.txt > {f}/out", "cat {f}/a.txt >> {f}/out", "cat {f}/a.txt 2> {f}/err", "cat {f}/a.txt >/dev/nullx", "cat {f}/a.txt > /dev/null/../x", "cat {f}/a.txt 1>&2x", "cat < {f}/a.txt", "cat <<EOF\nx\nEOF", "cat <<< x", "echo x &> {f}/out", "echo x >| {f}/out",
        // Background, other joiners, unfinished commands.
        "ls {f} &", "ls {f} & rm -rf {f}", "ls {f} || rm -rf {f}", "ls {f} |& sh", "ls {f} ;; ls {f}", "ls {f} &&", "ls {f} |", "&& ls {f}", "ls {f} && && ls {f}",
        // Globs, braces, groups, comments, escapes, line breaks.
        "cat {f}/*", "cat {f}/a.tx?", "cat {f}/[ab].txt", "cat {f}/{a,b}.txt", "cat {f}/a.txt^", "ls {f}/(a)", "(ls {f})", "{ ls {f}; }", "echo x # y", "echo a\\ b", "ls {f}\nrm -rf {f}", "ls {f} \\\nrm -rf", "echo !x", "echo {a}",
        // Quotes that don't close, or that another shell option would read differently.
        "echo 'a", "echo \"a", "echo 'a''b'", "echo \"a\\\nb\"",
        // What isn't the program, or comes before it.
        "FOO=bar ls {f}", "env ls {f}", "command ls {f}", "time ls {f}", "nohup ls {f}", "\"ls\" {f}", "l's' {f}", "/bin/ls {f}", "ls {f} | sh", "ls {f} | xargs rm", "ls {f} && rm -rf {f}", "ls {f} | tee {f}/x", "",  "   ", ";",
        // Each part is judged: one that isn't allowed refuses the whole line.
        "cat {f}/a.txt | cat /etc/passwd", "cat {f}/a.txt; cat {o}/secret",
    ]);
}

#[test]
fn a_relative_path_is_allowed_only_after_a_cd_into_the_folder_that_the_command_itself_makes() {
    let d = Dirs::new();
    d.allows(&[
        "cd {f}", "cd {f} && cat a.txt", "cd {f} && ls", "cd {f} && ls -la src && head -n 5 src/main.rs", "cd '{f}/sp ace' && cat x.txt", "cd {f}/src && cat main.rs | wc -l",
        "cd {f} && cat {f}/a.txt", "cd {f} && echo x | sort",
    ]);
    // Without one, the shell may be anywhere: a `cd` in an earlier call keeps.
    d.refuses(&["cat a.txt", "ls", "ls src", "cat ./a.txt"]);
    d.refuses(&[
        "cd {o} && cat secret", "cd src && cat main.rs", "cd . && ls", "cd ~ && ls", "cd && ls", "cd - && ls", "cd {f}/src/.. && ls", "cd {f}/nope && ls", "cd {f}/a.txt && ls", "cd {f} {f} && ls",
        // A `cd` that fails or runs in a subshell leaves the rest where it was.
        "cd {f}; cat a.txt", "cd {f} | cat a.txt", "cd {f} && ls; cat a.txt",
        // Only the first word of the line, once.
        "ls {f} && cd {f} && cat a.txt", "cd {f} && cd {o} && ls", "cd {f} && ls && cd /etc && cat passwd",
        "cd {f} && cat ../x", "cd {f} && cat ~/x", "cd {f} && cat /etc/passwd", "cd {f}/src && cat ../a.txt",
    ]);
    #[cfg(unix)]
    {
        d.link_out();
        d.refuses(&["cd {f}/link && cat secret", "cd {f} && cat link/secret", "cd {f} && ls link"]);
    }
}

#[test]
fn searching_and_reading_commands_are_allowed_inside_the_folder() {
    let d = Dirs::new();
    d.allows(&[
        "grep -rn 'fn main' {f}/src", "grep -n -e one -e two {f}/a.txt", "grep -c one {f}/a.txt {f}/b.txt", "grep -rli --include='*.rs' one {f}/src", "grep -A 3 -B2 -m 5 -w one {f}/a.txt", "cd {f} && grep -rn \"a\\|b\" src",
        "cat {f}/a.txt | grep -i one", "cat {f}/a.txt | grep -v 'one$'",
        "rg -n todo {f}/src", "rg -n -g '*.rs' -g '!target' todo {f}/src", "rg --files {f}/src", "rg -l -t rust -C 2 'fn (main|x)' {f}/src", "cd {f} && rg -n todo", "cd {f} && rg -n todo src a.txt 2>/dev/null | head -n 20", "cat {f}/a.txt | rg one",
        "find {f}/src -name '*.rs' -type f", "cd {f} && find . -maxdepth 2 -iname '*.TXT'", "find {f} -path '*/src/*' -not -name '*.o' -newer {f}/a.txt", "cd {f} && find . '(' -name a.txt -o -name b.txt ')' -print",
        "sed -n '1,20p' {f}/src/main.rs", "sed -n '5p' {f}/a.txt", "sed -n '1p;3,4p' {f}/a.txt", "sed -n '/fn main/,$p' {f}/src/main.rs", "cat {f}/a.txt | sed -n '$p'",
        "sort -rn {f}/a.txt", "sort -u -k 2 -t , {f}/a.txt {f}/b.txt", "cat {f}/a.txt | sort | uniq -c | sort -rn | head -n 5", "uniq -c {f}/a.txt",
        "cut -d , -f 1,2 {f}/a.txt", "cat {f}/a.txt | cut -c 1-5", "cat {f}/a.txt | tr -d ' '", "cat {f}/a.txt | tr a-z A-Z",
        "diff -u {f}/a.txt {f}/b.txt", "cd {f} && diff -rq src 'sp ace'",
        "stat -f %z {f}/a.txt", "du -sh {f}/src", "du -d 1 -h {f}", "file -b {f}/src/main.rs",
    ]);
}

#[test]
fn searching_and_reading_commands_are_refused_where_they_write_run_something_or_leave_the_folder() {
    let d = Dirs::new();
    d.refuses(&[
        "find {f} -exec rm '{}' ';'", "find {f} -execdir sh '{}' +", "find {f} -ok rm '{}' ';'", "find {f} -okdir rm '{}' ';'", "find {f} -delete", "find {f} -rm", "find {f} -fprint {f}/x", "find {f} -fprint0 x", "find {f} -fprintf x '%p'", "find {f} -fls x", "find -L {f}", "find {f} -follow", "find {f} -L", "find {o}", "find /", "find {f} {o}", "find {f} -newer {o}/secret", "find {f} -name x {o}", "find {f} -f {o}", "cd {f} && find . -files0-from x",
        "sed -i '' s/a/b/ {f}/a.txt", "sed -n -i '1p' {f}/a.txt", "sed -n 'w {f}/x' {f}/a.txt", "sed -n '1p;w x' {f}/a.txt", "sed -n '1e id' {f}/a.txt", "sed -n 'r /etc/passwd' {f}/a.txt", "sed -n 's/a/b/w x' {f}/a.txt", "sed -n '/x/w y' {f}/a.txt", "sed '1p' {f}/a.txt", "sed -n -f {f}/a.txt {f}/b.txt", "sed -n '1p' {o}/secret", "sed -n '1p' {f}/a.txt -i", "sed -n '1p' -e 'w x' {f}/a.txt",
        "sort -o {f}/out {f}/a.txt", "sort --output={f}/out {f}/a.txt", "sort --compress-program=sh {f}/a.txt", "sort -T {o} {f}/a.txt", "sort {o}/secret", "sort --files0-from={f}/a.txt", "uniq {f}/a.txt {f}/b.txt", "cat {f}/a.txt | uniq - {f}/out", "cut -f 1 {o}/secret",
        "rg --pre sh one {f}", "rg --pre=sh one {f}", "rg -z one {f}", "rg --search-zip one {f}", "rg -L one {f}", "rg --follow one {f}", "rg -f {o}/secret {f}", "rg --hostname-bin=x one {f}", "rg one {o}", "rg one /etc", "rg one", "cat {f}/a.txt | rg one {o}/secret",
        "grep -R one {f}/src", "grep -Z one {f}/a.txt", "grep -z one {f}/a.txt", "grep --filter='*:sh' one {f}/a.txt", "grep --pager=sh one {f}/a.txt", "grep --view=sh one {f}/a.txt", "grep --config={o}/secret one {f}/a.txt", "grep --save-config={f}/x one {f}/a.txt", "grep -f {o}/secret {f}/a.txt", "grep one {o}/secret", "grep -r one", "cat {f}/a.txt | grep -r one", "grep -e one {o}/secret", "grep one", "grep --exclude-from={o}/secret one {f}/a.txt",
        "diff {o}/secret {f}/a.txt", "diff {f}/a.txt", "diff -l {f}/a.txt {f}/b.txt", "diff --to-file={o}/secret {f}/a.txt",
        "stat -L {f}/a.txt", "stat {o}/secret", "du -L {f}", "du -H {f}", "du {o}", "file -z {f}/a.txt", "file -C {f}/a.txt", "file -f {f}/a.txt", "file -m {o}/secret {f}/a.txt", "file {o}/secret",
        "which -a ls > x",
    ]);
}

#[cfg(unix)]
#[test]
fn a_search_or_a_compare_is_refused_when_a_link_or_a_second_name_in_it_leads_out() {
    let d = Dirs::new();
    d.link_out();
    d.refuses(&["grep -rn s {f}", "cd {f} && rg s", "cd {f} && diff -r . src", "cat {f}/link/secret", "sed -n '1p' {f}/link/secret", "sort {f}/link/secret", "find {f}/link", "du {f}/link"]);
    // Listing names follows no link, so the folder's root may still be listed.
    d.allows(&["find {f} -name '*.rs'", "du -sh {f}", "grep -rn s {f}/src"]);
    // `diff` follows the links it meets, even to inside the folder, so it compares only folders that hold none.
    std::os::unix::fs::symlink(format!("{}/src", d.f), format!("{}/sp ace/again", d.f)).unwrap();
    d.refuses(&["cd {f} && diff -r src 'sp ace'"]);
    std::fs::remove_file(format!("{}/sp ace/again", d.f)).unwrap();
    std::fs::hard_link(format!("{}/secret", d.o), format!("{}/src/stolen", d.f)).unwrap();
    d.refuses(&["grep -rn s {f}/src", "cat {f}/src/stolen", "cd {f} && sed -n '1p' src/stolen", "cd {f} && diff -r src 'sp ace'"]);
}

#[test]
fn a_path_that_only_looks_like_the_folders_is_not_it() {
    let d = Dirs::new();
    // A Cyrillic letter for a Latin one, a fraction slash for a slash, a fullwidth dot.
    let other = d.f.replacen('a', "\u{430}", 1).replacen('o', "\u{43e}", 1);
    assert_ne!(other, d.f);
    assert!(d.ask(&format!("cat '{other}/a.txt'")).is_err());
    assert!(d.ask(&format!("cat '{}\u{2215}a.txt'", d.f)).is_err());
    assert!(d.ask(&format!("cat {}/a\u{ff0e}txt", d.f)).is_err(), "a bare word may only be plain ASCII");
}

#[test]
fn a_refusal_says_which_part_and_why() {
    let d = Dirs::new();
    let why = |command: &str| d.ask(&command.replace("{f}", &d.f)).unwrap_err();
    assert!(why("cat a.txt").contains("cd <") && why("cat a.txt").contains("absolute"), "{}", why("cat a.txt"));
    assert!(why("cat {f}/a.txt | rm x").contains("command 2"), "{}", why("cat {f}/a.txt | rm x"));
    assert!(why("echo $(id)").contains('$'), "{}", why("echo $(id)"));
    assert!(why("find {f} -delete").contains("find"), "{}", why("find {f} -delete"));
}
