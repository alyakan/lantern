/// Mermaid's colours for a palette, on its `base` theme: nodes a step off the diagram's card with the strong line round them,
/// ink for words, the secondary ink for arrows, and a sequence diagram's notes in saffron's soft fill (as the Mac's themed
/// looks do, see src/lib/mermaid.ts's diagramVariables). The card itself is the code block's colour.
public func mermaidThemeVariables(_ p: Palette) -> [String: String] {
    let dark = p == .dark
    let card = p.codeBackground.hex
    let node = (dark ? p.raised : p.ground).hex
    return [
        "background": card,
        "primaryColor": node,
        "primaryTextColor": p.ink.hex,
        "primaryBorderColor": p.lineStrong.hex,
        "secondaryColor": p.surface.hex,
        "secondaryTextColor": p.ink.hex,
        "secondaryBorderColor": p.lineStrong.hex,
        "tertiaryColor": card,
        "tertiaryTextColor": p.ink.hex,
        "tertiaryBorderColor": p.lineStrong.hex,
        "lineColor": p.ink2.hex,
        "textColor": p.ink.hex,
        "mainBkg": node,
        "nodeBorder": p.lineStrong.hex,
        "clusterBkg": p.surface.hex,
        "clusterBorder": p.lineStrong.hex,
        "edgeLabelBackground": card,
        "labelBackground": card,
        "titleColor": p.ink.hex,
        "actorBkg": node,
        "actorBorder": p.lineStrong.hex,
        "actorTextColor": p.ink.hex,
        "actorLineColor": p.faint.hex,
        "signalColor": p.ink2.hex,
        "signalTextColor": p.ink.hex,
        "labelBoxBkgColor": node,
        "labelBoxBorderColor": p.lineStrong.hex,
        "labelTextColor": p.ink.hex,
        "loopTextColor": p.ink.hex,
        "noteBkgColor": p.accentSoft.hex,
        "noteBorderColor": p.accent.hex,
        "noteTextColor": p.ink.hex,
        "activationBkgColor": p.surface.hex,
        "activationBorderColor": p.lineStrong.hex,
        "sequenceNumberColor": p.onAccent.hex,
        "fontSize": "15px",
    ]
}
