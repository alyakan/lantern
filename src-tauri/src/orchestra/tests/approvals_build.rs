//! The builds and checks a coordinator may allow, pinned to the thread's folder, in the form that fetches nothing where the
//! tool has one.

use super::approvals_reads::Dirs;

fn write(d: &Dirs, file: &str, text: &str) {
    let at = d.path().join(file);
    std::fs::create_dir_all(at.parent().unwrap()).unwrap();
    std::fs::write(at, text).unwrap();
}

/// A folder with a crate, a node project with three tools installed, a Swift package with no dependencies and an Xcode
/// project that needs no package from elsewhere.
fn project() -> Dirs {
    let d = Dirs::new();
    write(&d, "Cargo.toml", "[package]\nname = \"x\"\n");
    write(&d, "package.json", r#"{"scripts":{"test":"vitest run","build":"vite build","build:web":"vite build","lint":"eslint .","typecheck":"tsc","release":"gh release create","deploy":"x","publish:all":"x","postinstall":"x"}}"#);
    for tool in ["tsc", "vitest", "eslint"] {
        write(&d, &format!("node_modules/{tool}/bin.js"), "");
        std::fs::create_dir_all(d.path().join("node_modules/.bin")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(format!("../{tool}/bin.js"), d.path().join("node_modules/.bin").join(tool)).unwrap();
    }
    write(&d, "pkg/Package.swift", "// swift-tools-version: 6.0\nimport PackageDescription\nlet package = Package(name: \"K\", targets: [.target(name: \"K\", dependencies: [\"L\"]), .target(name: \"L\")])\n");
    write(&d, "project.yml", "name: App\n");
    write(&d, "App.xcodeproj/project.pbxproj", "{ isa = XCLocalSwiftPackageReference; relativePath = pkg; }");
    d
}

const XCODE: &str = "xcodebuild build -project {f}/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=iPhone 16' -disableAutomaticPackageResolution";

#[cfg(unix)]
#[test]
fn builds_and_checks_pinned_to_the_folder_are_allowed() {
    let d = project();
    d.allows(&[
        "cargo build --manifest-path {f}/Cargo.toml --offline", "cargo check --manifest-path {f}/Cargo.toml --frozen --all-targets", "cd {f} && cargo build --offline --release -p x --features a,b", "cd {f} && cargo check --offline --manifest-path Cargo.toml 2>&1 | tail -n 30",
        "cargo fmt --manifest-path {f}/Cargo.toml --check", "cd {f} && cargo fmt --check",
        "cargo test --manifest-path {f}/Cargo.toml --offline", "cargo clippy --manifest-path {f}/Cargo.toml --offline --all-targets -- -D warnings", "cd {f} && cargo test --lib -- orchestra:: --nocapture",
        "swift build --package-path {f}/pkg --disable-automatic-resolution", "cd {f}/pkg && swift build --disable-automatic-resolution --build-tests -c release",
        "cd {f} && npm test", "cd {f} && npm run build", "cd {f} && npm run typecheck 2>&1 | head -n 40", "npm --prefix {f} run lint", "npm --prefix {f} run build:web",
        "cd {f} && npx --no-install tsc --noEmit --incremental false --composite false --generateTrace null", "cd {f} && npx --no-install tsc --noEmit --incremental false --composite false --generateTrace null -p {f}", "cd {f} && npx --no-install vitest run src --reporter=dot", "cd {f}/src && npx --no-install vitest run", "cd {f} && npx --no-install eslint src --max-warnings 0 --fix",
        "cd {f} && xcodegen generate", "xcodegen generate --spec {f}/project.yml --quiet", "cd {f} && xcodegen generate --spec project.yml --project {f}",
        XCODE,
        "cd {f} && xcodebuild build-for-testing -project App.xcodeproj -scheme App -destination 'generic/platform=iOS Simulator' -disableAutomaticPackageResolution -quiet",
        "cd {f} && xcodebuild test-without-building -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,id=1234' -disableAutomaticPackageResolution -only-testing:AppTests/One -derivedDataPath {f}/dd 2>&1 | grep -E 'passed|failed'",
        "cd {f} && xcodebuild build -project App.xcodeproj -scheme App -configuration Debug -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO -disableAutomaticPackageResolution",
    ]);
}

#[cfg(unix)]
#[test]
fn what_would_fetch_install_publish_sign_or_write_elsewhere_is_refused() {
    let d = project();
    // A spec under a name an edit may write.
    std::fs::write(d.path().join("other.yml"), "name: App").unwrap();
    d.refuses(&["xcodegen generate --spec {f}/other.yml", "cd {f} && xcodegen generate --spec other.yml"]);
    d.refuses(&[
        "cargo build --manifest-path {f}/Cargo.toml", "cargo check --manifest-path {f}/Cargo.toml --locked", "cargo build --offline", "cargo build --manifest-path {o}/Cargo.toml --offline", "cd {f}/src && cargo build --offline", "cargo build --manifest-path {f}/Cargo.toml --offline --target-dir /tmp/x", "cargo build --manifest-path {f}/Cargo.toml --offline --config x", "cargo +nightly build --manifest-path {f}/Cargo.toml --offline", "cargo run --manifest-path {f}/Cargo.toml --offline", "cargo install --path {f} --offline", "cargo add serde", "cargo publish --manifest-path {f}/Cargo.toml", "cargo update --manifest-path {f}/Cargo.toml --offline", "cargo vendor --manifest-path {f}/Cargo.toml", "cargo fmt --manifest-path {f}/Cargo.toml", "cargo fmt --manifest-path {f}/Cargo.toml --check --all", "cargo fmt --manifest-path {f}/Cargo.toml -- --emit files", "cargo fmt",
        "swift build --package-path {f}/pkg", "swift build --disable-automatic-resolution", "swift build --package-path {f} --disable-automatic-resolution", "swift build --package-path {o} --disable-automatic-resolution", "swift build --package-path {f}/pkg --disable-automatic-resolution --scratch-path /tmp/x", "swift build --package-path {f}/pkg --disable-automatic-resolution -Xswiftc -x", "swift package --package-path {f}/pkg resolve", "swift run --package-path {f}/pkg", "swiftc x.swift",
        "npm test", "npm run build", "cd {f} && npm ci", "cd {f} && npm install", "cd {f} && npm i left-pad", "cd {f} && npm publish", "cd {f} && npm run release", "cd {f} && npm run deploy", "cd {f} && npm run publish:all", "cd {f} && npm run postinstall", "cd {f} && npm run nothing", "cd {f} && npm run build -- --outDir /tmp", "cd {f} && npm exec cowsay", "cd {f}/src && npm run build", "npm --prefix {o} run build", "cd {f} && npm run build --prefix {o}", "cd {f} && npm run build --registry x",
        "cd {f} && npx tsc --noEmit", "npx --no-install tsc --noEmit",
        // A tsconfig's tsBuildInfoFile and generateTrace may name a place anywhere, which a check writes unless told not to.
        "cd {f} && npx --no-install tsc --noEmit --incremental false", "cd {f} && npx --no-install tsc --noEmit --incremental false --composite false", "cd {f} && npx --no-install tsc --noEmit --incremental false --generateTrace null", "cd {f} && npx --no-install tsc --noEmit --incremental false --composite false --generateTrace null --composite true", "cd {f} && npx --no-install tsc --noEmit --incremental false --composite false --generateTrace null --generateTrace out", "cd {f} && npx --no-install tsc --noEmit --incremental false --composite false --generateTrace null --generateCpuProfile x",
        "cd {f} && npx --no-install tsc --noEmit", "cd {f} && npx --no-install tsc --noEmit --incremental", "cd {f} && npx --no-install tsc --noEmit --incremental true", "cd {f} && npx --no-install tsc --noEmit --incremental false --incremental true",
        // npx reads the word after `--no` as its value and keeps the tool's options for itself.
        "cd {f} && npx --no tsc --noEmit", "cd {f} && npx --no vitest run", "cd {f} && npx --no-install prettier --check src", "cd {f} && npx --no-install cowsay hi", "cd {o} && npx --no-install tsc --noEmit", "cd {f} && npx --yes tsc --noEmit", "cd {f} && npx --no-install tsc", "cd {f} && npx --no-install tsc --noEmit --outDir /tmp", "cd {f} && npx --no-install tsc -b", "cd {f} && npx --no-install tsc --noEmit -p {o}", "cd {f} && npx --no-install vitest", "cd {f} && npx --no-install vitest run --config {o}/x.ts", "cd {f} && npx --no-install eslint {o}", "cd {f} && npx --no-install eslint -o {o}/x src", "cd {f} && npx --no-install eslint --fix ../x", "cd {f} && npx -p evil tsc --noEmit", "cd {f} && npx --no-install -c 'sh' tsc --noEmit",
        "xcodegen generate", "cd {f} && xcodegen", "cd {f} && xcodegen generate --project {o}", "xcodegen generate --spec {o}/project.yml", "cd {f} && xcodegen generate --use-cache --cache-path /tmp/x",
        "xcodebuild build -project {f}/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=iPhone 16'",
        "xcodebuild archive -project {f}/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution",
        "xcodebuild test -project {f}/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution",
        "xcodebuild -exportArchive -archivePath x -exportOptionsPlist y -disableAutomaticPackageResolution",
        "xcodebuild -resolvePackageDependencies -project {f}/App.xcodeproj -disableAutomaticPackageResolution",
        "xcodebuild build -project {f}/App.xcodeproj -scheme App -disableAutomaticPackageResolution",
        "xcodebuild build -project {f}/App.xcodeproj -scheme App -destination 'platform=iOS,name=My Phone' -disableAutomaticPackageResolution",
        "xcodebuild build -project {f}/App.xcodeproj -scheme App -destination 'generic/platform=iOS' -disableAutomaticPackageResolution",
        "xcodebuild build -project {f}/App.xcodeproj -scheme App -destination 'platform=macOS' -disableAutomaticPackageResolution",
        "xcodebuild build -project {o}/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution",
        "cd {f} && xcodebuild build -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution -allowProvisioningUpdates",
        "cd {f} && xcodebuild build -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution OTHER_SWIFT_FLAGS=-x",
        "cd {f} && xcodebuild build -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution -derivedDataPath /tmp/x",
        "cd {f} && xcodebuild build -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution -xcconfig {o}/x",
        "cd {f} && xcodebuild build -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=x' -disableAutomaticPackageResolution -skipPackagePluginValidation",
    ]);
}

#[cfg(unix)]
#[test]
fn a_tool_linked_from_outside_the_folder_is_not_the_folders_own() {
    let d = project();
    std::os::unix::fs::symlink(format!("{}/secret", d.o), d.path().join("node_modules/.bin/prettier")).unwrap();
    d.refuses(&["cd {f} && npx --no-install prettier --check src"]);
}

#[cfg(unix)]
#[test]
fn a_swift_build_that_could_fetch_is_refused() {
    let d = project();
    d.allows(&["swift build --package-path {f}/pkg --disable-automatic-resolution", XCODE]);
    for dependency in [".package(url: \"https://example.com/x\", from: \"1.0.0\")", ".package (path: \"../y\")", ".binaryTarget(name: \"b\", url: \"https://example.com/b.zip\", checksum: \"x\")"] {
        write(&d, "pkg/Package.swift", &format!("let package = Package(name: \"K\", dependencies: [{dependency}])\n"));
        d.refuses(&["swift build --package-path {f}/pkg --disable-automatic-resolution", XCODE]);
    }
    write(&d, "pkg/Package.swift", "let package = Package(name: \"K\")\n");
    // SwiftPM reads a manifest made for its own version first.
    write(&d, "pkg/Package@swift-6.0.swift", "let package = Package(name: \"K\", dependencies: [.package(url: \"x\", from: \"1.0.0\")])\n");
    d.refuses(&["swift build --package-path {f}/pkg --disable-automatic-resolution", XCODE]);
    std::fs::remove_file(d.path().join("pkg/Package@swift-6.0.swift")).unwrap();
    // A record of packages once resolved: the manifest may name them in a way this doesn't read.
    write(&d, "pkg/Package.resolved", "{}");
    d.refuses(&["swift build --package-path {f}/pkg --disable-automatic-resolution"]);
    std::fs::remove_file(d.path().join("pkg/Package.resolved")).unwrap();
    write(&d, "App.xcodeproj/project.pbxproj", "{ isa = XCRemoteSwiftPackageReference; repositoryURL = \"https://example.com/x\"; }");
    d.refuses(&[XCODE]);
}

#[cfg(unix)]
#[test]
fn a_name_a_linter_or_formatter_would_expand_itself_does_not_lead_out_of_the_folder() {
    let d = project();
    write(&d, "node_modules/prettier/bin.js", "");
    std::os::unix::fs::symlink("../prettier/bin.js", d.path().join("node_modules/.bin/prettier")).unwrap();
    write(&d, "src/a b.ts", "");
    d.allows(&["cd {f} && npx --no-install prettier --check src 'src/**/*.ts' '*.json'", "cd {f} && npx --no-install eslint --fix 'src/a b.ts' src/main.rs"]);
    // Both expand a name that isn't a file as a pattern: braces and extended patterns reach anywhere.
    d.refuses(&[
        "cd {f} && npx --no-install prettier --write '{,x}{o}/**/*.ts'", "cd {f} && npx --no-install prettier --write '.{,x}./x/**/*.js'", "cd {f} && npx --no-install prettier --write '@(..)/x.ts'", "cd {f} && npx --no-install prettier --write 'src/+(..)/x.ts'",
        "cd {f} && npx --no-install eslint --fix '{,x}{o}/**/*.ts'", "cd {f} && npx --no-install eslint --fix '.{,x}./x.js'", "cd {f} && npx --no-install eslint --fix '@(..)/x.js'", "cd {f} && npx --no-install eslint --fix 'src/**/*.ts'", "cd {f} && npx --no-install eslint nothing-here",
    ]);
}

#[test]
fn a_pinned_toolchain_is_not_built_with_since_rustup_would_download_it() {
    for file in ["rust-toolchain.toml", "rust-toolchain"] {
        let d = project();
        write(&d, file, "[toolchain]\nchannel = \"nightly-2024-01-01\"\n");
        d.refuses(&["cargo build --manifest-path {f}/Cargo.toml --offline", "cargo check --manifest-path {f}/Cargo.toml --offline", "cargo fmt --manifest-path {f}/Cargo.toml --check", "cd {f} && cargo build --offline"]);
        d.allows(&["cargo test --manifest-path {f}/Cargo.toml"]);
    }
}

#[cfg(unix)]
#[test]
fn a_dependency_written_to_slip_past_is_still_seen() {
    let d = project();
    for manifest in [
        "let package = Package(name: \"K\", dependencies: [.package/**/(url/**/: \"x\", from: \"1.0.0\")])\n",
        "let package = Package(name: \"K\", dependencies: [.package//c\n(url//c\n: \"x\", from: \"1.0.0\")])\n",
        "let package = Package(name: \"K\", dependencies: [.`package`(url/**/: \"x\", from: \"1.0.0\")])\n",
    ] {
        write(&d, "pkg/Package.swift", manifest);
        d.refuses(&["swift build --package-path {f}/pkg --disable-automatic-resolution", XCODE]);
    }
    write(&d, "pkg/Package.swift", "let package = Package(name: \"K\")\n");
    d.allows(&[XCODE]);
    write(&d, "App.xcodeproj/project.pbxproj", "{ isa = \"XCRemote\\U0053wiftPackageReference\"; }");
    d.refuses(&[XCODE]);
    write(&d, "App.xcodeproj/project.pbxproj", "{}");
    write(&d, "App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved", "{}");
    d.refuses(&[XCODE]);
}

#[cfg(unix)]
#[test]
fn after_a_cd_through_a_link_the_tool_is_the_one_the_real_folder_finds() {
    let d = project();
    std::fs::create_dir_all(d.path().join("other/sub")).unwrap();
    std::fs::create_dir_all(d.path().join("other/node_modules/.bin")).unwrap();
    std::os::unix::fs::symlink(format!("{}/secret", d.o), d.path().join("other/node_modules/.bin/vitest")).unwrap();
    std::os::unix::fs::symlink(d.path().join("other/sub"), d.path().join("link")).unwrap();
    d.refuses(&["cd {f}/link && npx --no-install vitest run"]);
}

#[cfg(unix)]
#[test]
fn a_project_is_not_reached_through_a_link() {
    let d = project();
    let package = "{ isa = XCLocalSwiftPackageReference; relativePath = out; }";
    // From where the project is written `out` is nothing; from where it really is, it leads out of the folder.
    write(&d, "deep/er/App.xcodeproj/project.pbxproj", package);
    std::os::unix::fs::symlink(&d.o, d.path().join("deep/er/out")).unwrap();
    std::os::unix::fs::symlink(d.path().join("deep/er/App.xcodeproj"), d.path().join("Q.xcodeproj")).unwrap();
    // And the other way round: nothing from where it really is, out of the folder from where it is written.
    write(&d, "real/App.xcodeproj/project.pbxproj", package);
    std::fs::create_dir_all(d.path().join("a/b")).unwrap();
    std::os::unix::fs::symlink(&d.o, d.path().join("a/b/out")).unwrap();
    std::os::unix::fs::symlink(d.path().join("real/App.xcodeproj"), d.path().join("a/b/P.xcodeproj")).unwrap();
    for project in ["a/b/P.xcodeproj", "Q.xcodeproj"] {
        d.refuses(&[&XCODE.replace("App.xcodeproj", project)]);
    }
}

#[cfg(unix)]
#[test]
fn a_manifest_this_cannot_read_is_one_that_may_fetch() {
    let d = project();
    for manifest in [
        // A string inside a string: what looks like the start of a comment isn't one.
        "let package = Package(name: \"K\", dependencies: [\"\\(\"//\")\" == \"\" ? nil : .package(url: \"x\", from: \"1.0.0\")])\n",
        // A regular expression's quote, and then a comment inside what looked like a string.
        "let q = /\"/\nlet package = Package(name: \"K\", dependencies: [./**/package(url/**/: \"x\", from: \"1.0.0\")])\n",
        // A carriage return ends a comment too.
        "// a comment\rlet package = Package(name: \"K\", dependencies: [.package(url: \"x\", from: \"1.0.0\")])\n",
    ] {
        write(&d, "pkg/Package.swift", manifest);
        d.refuses(&["swift build --package-path {f}/pkg --disable-automatic-resolution", XCODE]);
    }
}
