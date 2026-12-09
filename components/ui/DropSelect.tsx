/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Select } from "@webpack/common";

/** Discord's dropdown for a short list of text options. Without a `value` it acts as a menu that shows the placeholder. */
export function DropSelect<T extends string>({ value, options, placeholder, disabled, onChange }: {
    value?: T;
    options: ReadonlyArray<{ value: T; label: string; disabled?: boolean; }>;
    placeholder?: string;
    disabled?: boolean;
    onChange: (value: T) => void;
}) {
    return (
        <Select
            placeholder={placeholder}
            options={[...options]}
            maxVisibleItems={6}
            closeOnSelect
            isDisabled={disabled}
            select={(v: T) => onChange(v)}
            isSelected={(v: T) => v === value}
            serialize={(v: T) => v}
        />
    );
}
