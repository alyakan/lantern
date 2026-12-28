/// What stands in front of every widget, so the shortest HTML already looks like Lantern: its colours, SF at the reader's own
/// text size (`textSize`, in points; everything is sized from it), its spacing, plain elements finished, and a few classes.
///
/// A widget sits in a card Lantern draws, on the card's surface colour, so the page itself has no background.
public func widgetStyle(_ p: Palette, textSize: Double) -> String {
    let dark = p == .dark
    // A box inside the widget's card: a step off the card, lighter in the light and raised in the dark.
    let box = (dark ? p.raised : p.ground).hex
    let size = min(max(textSize, 11), 64)
    // The select's arrow, drawn here: a styled select loses the system's.
    let arrow = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' fill='none' stroke='%23\(p.muted.hex.dropFirst())' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1.5 1.5 6 6l4.5-4.5'/%3E%3C/svg%3E\")"
    return pageVariables(p) + """
    :root{--box:\(box);--soft:\(p.accentSoft.hex);--working:\(p.working.hex);--notice:\(p.notice.hex);color-scheme:\(dark ? "dark" : "light")}
    *,*::before,*::after{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
    html{font-size:\(size)px;-webkit-text-size-adjust:100%;background:transparent}
    html,body{height:auto!important;min-height:0!important;margin:0;padding:0}
    /* What is wider than the card (a table at a large text size) is dragged to, not cut off. */
    html{overflow-x:auto}
    /* A long press is the card's menu, not a second one for selecting words; a field can still be edited. */
    body{-webkit-user-select:none;-webkit-touch-callout:none}
    input,textarea{-webkit-user-select:text}
    body{display:flow-root;padding:2px 14px 14px;color:var(--text);font:1rem/1.4 var(--ui);overflow-wrap:break-word;font-variant-numeric:tabular-nums}
    body>*:first-child{margin-top:0}
    body>*:last-child,.card>*:last-child{margin-bottom:0}
    .card>*:first-child{margin-top:0}
    h1,h2,h3,h4,h5,h6{margin:.9rem 0 .4rem;line-height:1.25;font-weight:600;text-wrap:balance}
    h1,h2{font-size:1.18rem}
    h3{font-size:1rem}
    h4,h5,h6{font-size:.82rem;color:var(--muted)}
    p,ul,ol,dl,figure,pre,blockquote{margin:.5rem 0}
    ul,ol{padding-left:1.3rem}
    li{margin:.2rem 0}
    li::marker{color:var(--muted)}
    a{color:inherit;text-decoration:underline}
    small,figcaption,.quiet{font-size:.82rem;color:var(--muted)}
    strong,b,dt{font-weight:600}
    dd{margin:0 0 .4rem}
    code,kbd,pre{font-family:var(--mono);font-size:.82rem}
    code{background:var(--code-bg);border-radius:5px;padding:.05em .3em}
    pre{background:var(--code-bg);border-radius:var(--radius-md);padding:.7rem .8rem;white-space:pre-wrap}
    pre code{background:none;padding:0;font-size:1em}
    blockquote{padding:0 0 0 .8rem;border-left:2px solid var(--line-strong);color:var(--text-2)}
    hr{border:0;border-top:1px solid var(--line);margin:.8rem 0}
    img,svg,canvas,video{max-width:100%;height:auto}
    svg{display:block;margin:.5rem auto;color:var(--text)}
    svg text{fill:currentColor;font-family:var(--ui)}

    table{width:100%;border-collapse:collapse;margin:.5rem 0;font-size:.9rem;line-height:1.3}
    caption{text-align:left;font-size:.82rem;color:var(--muted);padding-bottom:.3rem}
    th,td{text-align:left;vertical-align:top;padding:.5rem .6rem .5rem 0}
    th:last-child,td:last-child{padding-right:0}
    th{font-size:.78rem;font-weight:600;color:var(--muted)}
    thead th{border-bottom:1px solid var(--line-strong)}
    tbody tr+tr>*{border-top:1px solid var(--line)}
    tbody th{color:var(--text);font-size:.9rem}

    button,input,select,textarea{font:inherit;color:var(--text);margin:0}
    button,input[type=button],input[type=reset],input[type=submit]{-webkit-appearance:none;appearance:none;min-height:max(44px,2.6rem);min-width:44px;padding:.35rem .95rem;border:1px solid var(--line-strong);border-radius:var(--radius-md);background:var(--box);font-size:.95rem;font-weight:600;line-height:1.2;touch-action:manipulation}
    button:active,input[type=button]:active{background:var(--bg-hover);transform:scale(.98)}
    button:disabled,input:disabled,select:disabled{opacity:.45}
    input[type=range]{width:100%;height:44px;accent-color:var(--accent);touch-action:pan-y}
    input[type=checkbox],input[type=radio]{width:1.3rem;height:1.3rem;accent-color:var(--accent);vertical-align:-.25rem;flex:none}
    label{display:inline-block;min-height:24px}
    label:has(>input[type=checkbox]),label:has(>input[type=radio]){display:flex;align-items:center;gap:.65rem;min-height:max(44px,2.6rem);touch-action:manipulation}
    select,textarea,input[type=text],input[type=number],input[type=search],input[type=email],input:not([type]){-webkit-appearance:none;appearance:none;width:100%;min-height:max(44px,2.6rem);padding:.4rem .75rem;border:1px solid var(--line-strong);border-radius:var(--radius-md);background-color:var(--box)}
    select{padding-right:2.2rem;background-image:\(arrow);background-repeat:no-repeat;background-position:right .8rem center}
    textarea{min-height:5rem}
    ::placeholder{color:var(--faint)}
    progress{-webkit-appearance:none;appearance:none;display:block;width:100%;height:.55rem;margin:.4rem 0;border:0;border-radius:99px;overflow:hidden;background:var(--line)}
    progress::-webkit-progress-bar{background:var(--line)}
    progress::-webkit-progress-value{background:var(--accent);border-radius:99px}
    :focus-visible{outline:2px solid var(--accent-ink);outline-offset:2px}

    .card{background:var(--box);border:1px solid var(--line);border-radius:var(--card-radius,14px);padding:.75rem .85rem;margin:.6rem 0;min-width:0}
    .row{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem;margin:.6rem 0}
    .row>*{margin:0;min-width:0}
    /* A button is never narrower than its words: at a large text size the row wraps, rather than a letter to a line. */
    .row>:is(button,input[type=button],input[type=submit],input[type=reset]){min-width:fit-content}
    .row>.card{flex:1 1 8rem;align-self:stretch}
    .row>input[type=range]{flex:1 1 10rem}
    /* A row of buttons, and a slider, stay big enough to press, whatever a view's own style says. */
    .row>button,.segmented>button{min-height:max(44px,2.6rem)!important}
    input[type=range]{min-height:44px!important}
    .grid{display:grid;gap:.6rem;margin:.6rem 0;grid-template-columns:repeat(auto-fit,minmax(min(100%,8.5rem),1fr))}
    .grid>*{margin:0;min-width:0}
    .big{display:block;font-size:2rem;font-weight:700;line-height:1.1;letter-spacing:-.01em}
    .good{color:var(--add)}
    .bad{color:var(--del)}
    .good:not(tr,.card)::before,.card.good>:first-child::before{content:"✓\\00a0" / "Good: "}
    .bad:not(tr,.card)::before,.card.bad>:first-child::before{content:"✕\\00a0" / "Bad: "}
    .card.good{color:var(--text);border-color:var(--add)}
    .card.bad{color:var(--text);border-color:var(--del)}
    /* A row of choices with one chosen, said by a tick as well as the colour. */
    .segmented{display:flex;flex-wrap:wrap;gap:2px;margin:.6rem 0;padding:3px;border:1px solid var(--line-strong);border-radius:var(--radius-md);background:var(--box)}
    .segmented>button{flex:1 1 auto;margin:0;border-color:transparent;background:transparent}
    .segmented>button[aria-pressed=true]{background:var(--soft);border-color:var(--accent-ink);box-shadow:none}
    .segmented>button[aria-pressed=true]::after{content:"\\00a0✓" / ""}
    .pick{text-align:left}
    .chips{display:flex;flex-wrap:wrap;gap:.45rem;margin:.6rem 0}
    .chips>*{margin:0;border-radius:99px;font-size:.88rem}
    .pick[aria-pressed=true],.pick.on,.chips>[aria-pressed=true],.chips>.on,button[aria-pressed=true]{background:var(--soft);border-color:var(--accent-ink);box-shadow:inset 0 0 0 1px var(--accent-ink)}
    .pick[aria-pressed=true]::after,.pick.on::after,.chips>[aria-pressed=true]::after,.chips>.on::after{content:"\\00a0✓" / ""}
    @media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:1ms!important;scroll-behavior:auto!important}button:active{transform:none}}
    """
}
