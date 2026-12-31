//! Reads gear files as the Move will: `cargo run -p gear --example check-gear
//! -- [--bytes] FILE...`. `--bytes` prints what each position sends.

fn main() {
    let (flags, files): (Vec<String>, Vec<String>) = std::env::args().skip(1).partition(|a| a == "--bytes");
    let mut bad = 0;
    for f in &files {
        let text = std::fs::read_to_string(f).map_err(|e| e.to_string());
        match text.and_then(|t| gear::check(&t)) {
            Err(e) => {
                bad += 1;
                println!("{f}: {e}");
            }
            Ok(c) if flags.is_empty() => println!("{f}: {} controls", c.len()),
            Ok(c) => {
                println!("{f}");
                for (name, all) in c {
                    let hex = |b: &Vec<u8>| b.iter().map(|x| format!("{x:02X}")).collect::<String>();
                    println!("{name}\t{}", all.iter().map(hex).collect::<Vec<_>>().join(" "));
                }
            }
        }
    }
    std::process::exit((bad > 0) as i32);
}
