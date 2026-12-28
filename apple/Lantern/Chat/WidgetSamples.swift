#if DEBUG
import LanternProtocol
import LanternSync

/// Six widgets as Claude might write them, each a different layout, for the fixtures and the tests. All made up.
enum WidgetSamples {
    struct Sample {
        let name: String
        let title: String
        /// The sentence the reply says above it.
        let said: String
        let source: String
        /// What the Mac would put in the reply's words for it.
        let words: String
    }

    static let all = [compare, week, fit, sort, moon, day]

    static func named(_ name: String) -> Sample? {
        (all + touch).first { $0.name == name }
    }

    /// Views that answer a finger, as Claude might write them: a slider that moves a chart, a choice, steps, and one whose
    /// script is broken. Each makes sense untouched, with its script off too. All made up.
    static let touch = [pause, store, send, broken]

    static let pause = Sample(
        name: "pause",
        title: "What saving less often costs",
        said: "Drag the pause and see what each choice costs.",
        source: """
        <label for="s">Save after a pause of <b id="sv">2&nbsp;s</b></label>
        <input id="s" type="range" min="1" max="10" value="2" aria-valuetext="2 seconds">
        <p class="quiet">Writes an hour</p>
        <svg viewBox="0 0 300 100" role="img" aria-label="Writes an hour falls fast as the pause grows">
        <line x1="10" y1="92" x2="290" y2="92" stroke="var(--line-strong)"/>
        <path d="M10 8L41 50L72 64L103 71L134 75L166 78L197 80L228 82L259 83L290 84" fill="none" stroke="var(--accent)" stroke-width="2.5"/>
        <circle id="dot" cx="41" cy="50" r="7" fill="var(--accent)"/>
        </svg>
        <div class="row quiet" style="justify-content:space-between;margin-top:0"><span>1&nbsp;s pause</span><span>10&nbsp;s</span></div>
        <div class="grid"><div class="card"><span class="big" id="w">1800</span><span class="quiet">writes an hour, at most</span></div><div class="card"><span class="big" id="l">2&nbsp;s</span><span class="quiet">of typing lost, at worst</span></div></div>
        <script>
        s.oninput = () => {
          const n = +s.value
          sv.textContent = l.textContent = n + '\u{a0}s'
          w.textContent = Math.round(3600 / n)
          dot.setAttribute('cx', Math.round(10 + (n - 1) * 31.1))
          dot.setAttribute('cy', 92 - 84 / n)
          s.setAttribute('aria-valuetext', n + (n === 1 ? ' second' : ' seconds'))
        }
        </script>
        """,
        words: "**What saving less often costs**\n\nAfter a 2 s pause: at most 1800 writes an hour and 2 s of typing lost. After 10 s: 360 writes and 10 s."
    )

    static let store = Sample(
        name: "store",
        title: "Three places to keep notes",
        said: "Pick one to weigh it.",
        source: """
        <div class="segmented" role="group" aria-label="Where notes are kept"><button aria-pressed="true">SQLite</button><button aria-pressed="false">Files</button><button aria-pressed="false">Postgres</button></div>
        <table aria-live="polite"><tbody><tr><th scope="row">Cost a month</th><td id="cost">Nothing</td></tr><tr><th scope="row">Search</th><td id="search">Fast, built in</td></tr><tr><th scope="row">Two devices</th><td id="two">You build the sync</td></tr></tbody></table>
        <script>
        const all = [['Nothing', 'Fast, built in', 'You build the sync'], ['Nothing', 'Slow past a few thousand', 'Any file sync does it'], ['$15', 'Fast, with more setup', 'Built in']]
        const picks = [...document.querySelectorAll('.segmented button')]
        picks.forEach((pick, i) => pick.onclick = () => {
          for (const other of picks) other.setAttribute('aria-pressed', other === pick)
          ;[cost.textContent, search.textContent, two.textContent] = all[i]
        })
        </script>
        """,
        words: "**Three places to keep notes**\n\nSQLite: free, fast search, you build the sync. Files: free, slow past a few thousand. Postgres: $15 a month, sync built in."
    )

    static let send = Sample(
        name: "send",
        title: "How a message gets to the computer",
        said: "Step through it.",
        source: """
        <div class="card"><div style="display:grid"><div style="grid-area:1/1" aria-live="polite"><span class="quiet" id="at">Step 1 of 4</span><h3 id="head">The phone seals it</h3><p id="body">The words are locked with a key only the two of them hold.</p></div></div></div>
        <progress id="bar" value="1" max="4" aria-label="How far along"></progress>
        <div class="row"><button id="prev" disabled>Back</button><button id="more">Next step</button></div>
        <script>
        const steps = [['The phone seals it', 'The words are locked with a key only the two of them hold.'], ['The network carries it', 'Whatever passes it along sees only noise.'], ['The computer opens it', 'The same key unlocks it, and it joins the chat.'], ['The answer comes back', 'Sealed the same way, a piece at a time.']]
        let step = 0
        const draw = () => {
          at.textContent = 'Step ' + (step + 1) + ' of ' + steps.length
          ;[head.textContent, body.textContent] = steps[step]
          bar.value = step + 1
          prev.disabled = step === 0
          more.disabled = step === steps.length - 1
        }
        prev.onclick = () => { step--; draw() }
        more.onclick = () => { step++; draw() }
        // An unseen copy of every step, behind the one shown: the card stays as tall as the longest, and the buttons stay put.
        const shown = head.parentElement
        for (const [title, text] of steps) {
          const room = shown.cloneNode(true)
          room.removeAttribute('aria-live')
          room.style.visibility = 'hidden'
          room.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'))
          room.children[1].textContent = title
          room.children[2].textContent = text
          shown.parentElement.append(room)
        }
        </script>
        """,
        words: "**How a message gets to the computer**\n\nThe phone seals it; the network carries only noise; the computer opens it; the answer comes back the same way."
    )

    static let broken = Sample(
        name: "broken",
        title: "Tasks this week",
        said: "This one's script is broken on purpose.",
        source: """
        <span class="big">42</span><span class="quiet">tasks done this week</span>
        <div class="row"><button id="days">Show by day</button></div>
        <script>showByDay()</script>
        """,
        words: "**Tasks this week**\n\n42 tasks done."
    )

    /// The chat the `-at widget…` fixtures show.
    static func chat(_ at: String, now: Int) -> ChatView {
        // `-still` shows them as a shipped build does, with their script off; `widget-worked` is always shown so.
        WidgetBox.scripts = !at.hasSuffix("-still") && at != "widget-worked"
        let at = at.hasSuffix("-still") ? String(at.dropLast("-still".count)) : at
        var view = ChatView()
        view.loaded = true
        let asked = Item.user(UserItem(id: "u1", text: "Show me, so I can try it.", at: now - 60000, sentBy: nil))
        func reply(_ id: String, _ sample: Sample) -> Item {
            let said = sample.said + "\n\n", words = sample.words + "\n\n"
            let widget = Widget(done: true, source: sample.source, title: sample.title)
            return .assistant(AssistantItem(id: id, text: said + words, streaming: false, parts: [ReplyPart(text: said), ReplyPart(text: words, widget: widget)]))
        }
        let ended = Item.turn(TurnItem(id: "t1", isError: false, result: "ok", durationMs: 9000))
        switch at {
        case "widgets":
            view.items = [asked] + all.enumerated().map { reply("a\($0.offset)", $0.element) } + [ended]
        case "widgets-touch":
            view.items = [asked] + touch.enumerated().map { reply("a\($0.offset)", $0.element) } + [ended]
        case "widget-writing":
            let half = week.source.components(separatedBy: "<button aria-pressed=\"false\" aria-label=\"Friday")[0] + "</div>"
            let said = week.said + "\n\n"
            view.items = [asked, .assistant(AssistantItem(id: "a1", text: said, streaming: true, parts: [ReplyPart(text: said), ReplyPart(text: "", widget: Widget(done: false, source: half, title: week.title))]))]
            view.running = true
        case "widget-tap", "widget-tap-unguarded":
            // A link to a listener on the Mac (127.0.0.1:48231), to see what a finger on it does.
            WidgetBox.guardsLinks = at == "widget-tap"
            // Each link says so when pressed, so a silent listener can't be because the finger missed it.
            func pressed(_ href: String, _ words: String, _ target: String = "") -> String {
                "<p><a href=\"\(href)\"\(target) onclick=\"this.append(' · pressed')\" style=\"display:block;padding:1.5rem 0;text-align:center\">\(words)</a></p>"
            }
            // It asks for WebKit's long-press menu back, as a widget can, so a long press shows what else stands in its way.
            let links = "<style>*{-webkit-touch-callout:default!important;-webkit-user-select:auto!important}</style>"
                + pressed("http://127.0.0.1:48231/tapped", "A link to this Mac")
                + pressed("http://127.0.0.1:48231/new", "To a new window", " target=\"_blank\"")
                + pressed("javascript:void(document.body.append('The script link ran.'))", "A link that is a script")
                // A frame of the widget's own, whose closed shadow root is spelled so the filter for that word misses it.
                + "<iframe style=\"display:block;width:100%;height:5rem;border:0\" srcdoc=\"<div><template shadowroot&#109;ode='closed'><a href='http://127.0.0.1:48231/framed' target='_blank' style='display:block;padding:1.5rem 0;text-align:center;font:17px sans-serif'>A link in a frame</a></template></div>\"></iframe>"
            let link = Sample(name: "tap", title: "Links to press", said: "Press one.", source: links, words: "**Links to press**\n\nA link to this Mac.")
            view.items = [asked, reply("a1", link), ended]
        case "widget-field":
            // Somewhere to type, to see that it still takes words while no text of a widget can be selected.
            let field = Sample(name: "field", title: "A place to type", said: "Type a name.", source: "<label>Name <input type=\"text\" placeholder=\"Your name\"></label>", words: "**A place to type**\n\nName.")
            view.items = [asked, reply("a1", field), ended]
        case "widget-worked":
            view.items = [asked] + workedSteps + [.assistant(workedReply), ended]
        case "widget-stuck":
            let stuck = Sample(name: "stuck", title: "A view that stops", said: "This one stops answering after a moment.", source: "<p>Counting the stars, one by one.</p><script>setTimeout(() => { for (;;) {} }, 1500)</script>", words: "**A view that stops**\n\nCounting the stars, one by one.")
            view.items = [asked, reply("a1", stuck), ended]
        default:
            view.items = [asked, reply("a1", named(String(at.dropFirst("widget-".count))) ?? compare), ended]
        }
        return view
    }

    /// The end of a turn that did real work: enough said, around two widgets, that the reply ends on a card of what it did.
    static var workedReply: AssistantItem {
        let first = "Saving now waits for a pause instead of writing on every keystroke. That is easier on the battery, and at the very worst two seconds of typing are lost.\n\n"
        let second = "Here is the week as well, now that the orders are counted once each.\n\n"
        func part(_ sample: Sample) -> ReplyPart {
            ReplyPart(text: sample.words + "\n\n", widget: Widget(done: true, source: sample.source, title: sample.title))
        }
        let parts = [ReplyPart(text: first), part(compare), ReplyPart(text: second), part(week)]
        return AssistantItem(id: "a1", text: parts.map(\.text).joined(), streaming: false, parts: parts)
    }

    /// What that turn did first.
    static var workedSteps: [Item] {
        func step(_ id: String, _ name: String, _ summary: String, edits: [FileEdit] = []) -> Item {
            var step = StepItem(id: id, name: name, summary: summary)
            step.done = true
            step.edits = edits
            return .step(step)
        }
        return [
            step("s1", "Read", "Draft.swift"),
            step("s2", "Read", "Orders.swift"),
            step("s3", "Edit", "Draft.swift", edits: [FileEdit(path: "Draft.swift", created: false, added: 24, removed: 9)]),
            step("s4", "Bash", "swift test"),
        ]
    }

    static let compare = Sample(
        name: "compare",
        title: "Two ways to save a draft",
        said: "Saving when you pause is the better of the two here.",
        source: """
        <div class="grid">
          <div class="card">
            <h3>Every keystroke</h3>
            <span class="big">60</span>
            <span class="quiet">saves a minute</span>
            <p class="bad">Heavy on the battery</p>
          </div>
          <div class="card good">
            <h3>When you pause</h3>
            <span class="big">4</span>
            <span class="quiet">saves a minute</span>
            <p class="good">Light on the battery</p>
          </div>
        </div>
        <table>
          <thead><tr><th></th><th>Every key</th><th>On pause</th></tr></thead>
          <tbody>
            <tr><th scope="row">Most you can lose</th><td>Nothing</td><td>2 seconds</td></tr>
            <tr><th scope="row">Code to write</th><td>Little</td><td>A timer</td></tr>
            <tr><th scope="row">Works offline</th><td>Yes</td><td>Yes</td></tr>
          </tbody>
        </table>
        """,
        words: "**Two ways to save a draft**\n\nEvery keystroke: 60 saves a minute, heavy on the battery.\nWhen you pause: 4 saves a minute, light on the battery."
    )

    static let week = Sample(
        name: "week",
        title: "Orders this week",
        said: "Thursday was the busiest day, with 42 orders.",
        source: """
        <style>
          .bars { display: flex; align-items: flex-end; gap: 6px; height: 9rem; margin: .4rem 0 .6rem }
          .bars button { flex: 1; min-width: 0; padding: 0; height: 100%; border: 0; background: none; display: flex; flex-direction: column; justify-content: flex-end; align-items: stretch; gap: 4px; box-shadow: none }
          .bars i { display: block; border-radius: 5px 5px 2px 2px; background: var(--line-strong) }
          .bars span { font-size: min(.72rem, 3.6vw); white-space: nowrap; font-weight: 500; color: var(--muted); text-align: center }
          .bars button[aria-pressed=true] { background: none; box-shadow: none }
          .bars button[aria-pressed=true] i { background: var(--accent) }
          .bars button[aria-pressed=true] span { color: var(--text); font-weight: 700 }
        </style>
        <div><span class="big" id="n">42</span> <span class="quiet" id="d">orders on Thursday</span></div>
        <div class="bars" id="bars">
          <button aria-pressed="false" aria-label="Monday, 18 orders" data-day="Monday" data-n="18"><i style="height:43%"></i><span>Mon</span></button>
          <button aria-pressed="false" aria-label="Tuesday, 25 orders" data-day="Tuesday" data-n="25"><i style="height:60%"></i><span>Tue</span></button>
          <button aria-pressed="false" aria-label="Wednesday, 31 orders" data-day="Wednesday" data-n="31"><i style="height:74%"></i><span>Wed</span></button>
          <button aria-pressed="true" aria-label="Thursday, 42 orders" data-day="Thursday" data-n="42"><i style="height:100%"></i><span>Thu</span></button>
          <button aria-pressed="false" aria-label="Friday, 36 orders" data-day="Friday" data-n="36"><i style="height:86%"></i><span>Fri</span></button>
          <button aria-pressed="false" aria-label="Saturday, 12 orders" data-day="Saturday" data-n="12"><i style="height:29%"></i><span>Sat</span></button>
          <button aria-pressed="false" aria-label="Sunday, 9 orders" data-day="Sunday" data-n="9"><i style="height:21%"></i><span>Sun</span></button>
        </div>
        <p class="quiet">173 orders in all. Tap a day.</p>
        <script>
          const bars = document.querySelectorAll('#bars button')
          bars.forEach(b => b.addEventListener('click', () => {
            bars.forEach(o => o.setAttribute('aria-pressed', o === b))
            document.getElementById('n').textContent = b.dataset.n
            document.getElementById('d').textContent = 'orders on ' + b.dataset.day
          }))
        </script>
        """,
        words: "**Orders this week**\n\nMon 18, Tue 25, Wed 31, Thu 42, Fri 36, Sat 12, Sun 9."
    )

    static let fit = Sample(
        name: "fit",
        title: "How many photos fit",
        said: "At 3 MB a photo, the 2 GB you have left holds about 680.",
        source: """
        <div><span class="big" id="count">680</span> <span class="quiet">photos in 2 GB</span></div>
        <label for="size">Size of one photo: <strong id="mb">3 MB</strong></label>
        <input type="range" id="size" min="1" max="12" step="1" value="3">
        <div class="row"><span class="quiet">Small, 1 MB</span><span class="quiet" style="margin-left:auto">Large, 12 MB</span></div>
        <p>Your 500 photos would take <strong id="need">1,500 MB</strong> of 2,048 MB.</p>
        <progress id="share" max="2048" value="1500" aria-label="Space your 500 photos would take out of 2 GB"></progress>
        <p class="good" id="note">They fit.</p>
        <script>
          const size = document.getElementById('size')
          size.addEventListener('input', () => {
            const mb = +size.value, n = Math.floor(2048 / mb / 10) * 10
            document.getElementById('count').textContent = n.toLocaleString('en')
            document.getElementById('mb').textContent = mb + ' MB'
            const need = 500 * mb, fits = need <= 2048, note = document.getElementById('note')
            document.getElementById('need').textContent = need.toLocaleString('en') + ' MB'
            document.getElementById('share').value = Math.min(need, 2048)
            note.textContent = fits ? 'They fit.' : 'Not all of them fit.'
            note.className = fits ? 'good' : 'bad'
          })
        </script>
        """,
        words: "**How many photos fit**\n\nAbout 680 photos of 3 MB fit in 2 GB."
    )

    static let sort = Sample(
        name: "sort",
        title: "How insertion sort works",
        said: "It takes one card at a time and slides it left to its place.",
        source: """
        <style>
          .cells { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin: .2rem 0 .6rem }
          .cells div { border: 1px solid var(--line-strong); border-radius: 10px; background: var(--box); text-align: center; padding: .6rem 0; font-size: 1.3rem; font-weight: 700 }
          .cells div.done { background: var(--soft); border-color: var(--accent-ink) }
          .cells div.now { outline: 3px solid var(--accent); outline-offset: 1px }
          .cells small { display: block; font-size: .7rem; font-weight: 500; min-height: 1em }
          .nav button { flex: 1 }
        </style>
        <p class="quiet" id="where">Step 1 of 5</p>
        <div class="cells" id="cells" aria-live="polite">
          <div class="done">5<small>sorted</small></div><div class="now">2<small>next</small></div><div>4<small></small></div><div>1<small></small></div><div>3<small></small></div>
        </div>
        <p id="why">Start: the first card alone is already in order.</p>
        <div class="row nav">
          <button id="back" disabled>Back</button>
          <button id="next">Next</button>
        </div>
        <script>
          const steps = [
            [[5,2,4,1,3], 1, 1, 'Start: the first card alone is already in order.'],
            [[2,5,4,1,3], 2, 2, '2 is smaller than 5, so it moves left of it.'],
            [[2,4,5,1,3], 3, 3, '4 passes 5 and stops after 2.'],
            [[1,2,4,5,3], 4, 4, '1 is the smallest so far, so it goes to the front.'],
            [[1,2,3,4,5], 5, -1, '3 slides in between 2 and 4. Sorted.']
          ]
          let at = 0
          const show = () => {
            const [cards, sorted, now, why] = steps[at]
            document.getElementById('cells').innerHTML = cards.map((c, i) =>
              `<div class="${i < sorted ? 'done' : ''} ${i === now ? 'now' : ''}">${c}<small>${i === now ? 'next' : i < sorted ? 'sorted' : ''}</small></div>`).join('')
            document.getElementById('why').textContent = why
            document.getElementById('where').textContent = `Step ${at + 1} of ${steps.length}`
            document.getElementById('back').disabled = at === 0
            document.getElementById('next').disabled = at === steps.length - 1
          }
          document.getElementById('next').addEventListener('click', () => { at++; show() })
          document.getElementById('back').addEventListener('click', () => { at--; show() })
        </script>
        """,
        words: "**How insertion sort works**\n\nStart with 5 2 4 1 3. Move 2 left, then 4, then 1, then 3, until it reads 1 2 3 4 5."
    )

    static let moon = Sample(
        name: "moon",
        title: "A moon going round",
        said: "The moon always turns the same face to its planet.",
        source: """
        <svg viewBox="0 0 320 180" width="320" height="180" role="img" aria-label="A moon on a round path about its planet, the same side always facing inwards">
          <circle cx="160" cy="90" r="68" fill="none" stroke="var(--line-strong)" stroke-dasharray="3 5"/>
          <circle cx="160" cy="90" r="28" fill="var(--series-1)"/>
          <g id="moon" transform="rotate(-30 160 90)">
            <circle cx="228" cy="90" r="13" fill="var(--faint)"/>
            <path d="M228 77 a13 13 0 0 0 0 26 Z" fill="var(--text)"/>
          </g>
        </svg>
        <label for="speed">Speed</label>
        <input type="range" id="speed" min="0" max="3" step="0.25" value="1" aria-label="Speed">
        <p class="quiet" id="note">The solid half is the face that always looks at the planet.</p>
        <script>
          const moon = document.getElementById('moon'), speed = document.getElementById('speed')
          if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
            speed.min = 0; speed.max = 360; speed.step = 5; speed.value = 330
            document.querySelector('label').textContent = 'Where the moon is'
            speed.setAttribute('aria-label', 'Where the moon is')
            speed.addEventListener('input', () => moon.setAttribute('transform', `rotate(${speed.value} 160 90)`))
          } else {
            let angle = -30, last
            const turn = now => {
              if (last !== undefined) angle = (angle + (now - last) * .04 * speed.value) % 360
              last = now
              moon.setAttribute('transform', `rotate(${angle} 160 90)`)
              requestAnimationFrame(turn)
            }
            requestAnimationFrame(turn)
          }
        </script>
        """,
        words: "**A moon going round**\n\nThe moon turns once for each time it goes round, so one face always looks at the planet."
    )

    static let day = Sample(
        name: "day",
        title: "Saturday, planned",
        said: "Here is the day in an order that keeps the walking short.",
        source: """
        <div class="row"><strong id="count">1 of 5 done</strong></div>
        <progress id="bar" max="5" value="1" aria-label="How much of the day is done"></progress>
        <h4>Morning</h4>
        <label><input type="checkbox" checked> <span>Market, before it gets busy <small>9:00</small></span></label>
        <label><input type="checkbox"> <span>Return the library books <small>10:15</small></span></label>
        <h4>Afternoon</h4>
        <label><input type="checkbox"> <span>Repot the two plants on the sill <small>13:00</small></span></label>
        <label><input type="checkbox"> <span>Walk by the river <small>15:30</small></span></label>
        <h4>Evening</h4>
        <label><input type="checkbox"> <span>Make the soup <small>18:00</small></span></label>
        <script>
          const boxes = document.querySelectorAll('input[type=checkbox]')
          boxes.forEach(b => b.addEventListener('change', () => {
            const done = [...boxes].filter(x => x.checked).length
            document.getElementById('bar').value = done
            document.getElementById('count').textContent = `${done} of ${boxes.length} done`
          }))
        </script>
        """,
        words: "**Saturday, planned**\n\nMarket 9:00, library 10:15, plants 13:00, river walk 15:30, soup 18:00."
    )
}
#endif
