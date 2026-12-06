/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, Tooltip } from "@webpack/common";

/** One line of text that ends in "…" when it does not fit. Only then does hover show the whole text. */
export function TruncatedText({ text, style }: { text: string; style?: React.CSSProperties; }) {
    const ref = React.useRef<HTMLSpanElement>(null);
    const [cut, setCut] = React.useState(false);

    React.useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const check = () => setCut(el.scrollWidth > el.clientWidth);
        check();
        const observer = new ResizeObserver(check);
        observer.observe(el);
        return () => observer.disconnect();
    }, [text]);

    return (
        <Tooltip text={text} shouldShow={cut}>
            {props => (
                <span {...props} ref={ref} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, ...style }}>
                    {text}
                </span>
            )}
        </Tooltip>
    );
}
