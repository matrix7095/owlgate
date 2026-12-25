import { Badge, Box, Button, env, IconButton, RelativeTime, Row, Spinner, Tab, Tabs, Text, type IconName, type OrcaNode, type OrcaTextNode } from "orca";
import { formatRelativeTimeCompact, shouldUseNativeRelativeTime, type LocalePreference, type SupportedLocale } from "../../i18n/index.js";
import type { Tone } from "../format/status.js";

interface Children { readonly children?: OrcaNode }

export const Grow = ({ children }: Children) => <Box grow minWidth={0}>{children}</Box>;
export const NoShrink = ({ children }: Children) => <Box shrink={false}>{children}</Box>;
export const HRow = ({ gap = "xs", wrap, children }: Children & { readonly gap?: "xs" | "sm"; readonly wrap?: boolean }) => (
  <Row align="center" gap={gap} {...(wrap ? { wrap: true } : {})}>{children}</Row>
);
export const SplitRow = ({ align = "center", gap = "xs", wrap, children }: Children & { readonly align?: "start" | "center" | "end"; readonly gap?: "xs" | "sm"; readonly wrap?: boolean }) => (
  <Row justify="between" align={align} gap={gap} {...(wrap ? { wrap: true } : {})}>{children}</Row>
);
export const Muted = ({ truncate, children }: Children & { readonly truncate?: boolean }) => <Text size="xs" muted {...(truncate ? { truncate: true } : {})}>{children}</Text>;

interface ChipProps { readonly tone?: Tone; readonly label: string; readonly pill?: boolean; readonly background?: "muted" | "card"; /** Shortens the text instead of the row around it. */ readonly fit?: boolean }
export function Chip({ tone = "neutral", label, pill, background = "muted", fit }: ChipProps) {
  const isNeutral = tone === "neutral";
  return (
    <Box
      direction="row" align="center" {...(fit ? { minWidth: 0, maxWidth: "100%" as const } : { shrink: false })}
      paddingX={pill ? "sm" : "xs"} paddingY="none" radius={pill ? "full" : "sm"} border={isNeutral ? true : tone} background={isNeutral ? background : tone}
    >
      <Text size="xs" weight="medium" tone={tone} {...(fit ? { truncate: true } : {})} {...(pill ? {} : { muted: isNeutral })}>{label}</Text>
    </Box>
  );
}
export const StatusPill = (props: { readonly tone: Tone; readonly label: string }) => <Chip {...props} pill />;

/** What is going on: a spinner while it runs, a badge when it needs somebody. */
export const StateIndicator = ({ running, tone, label, pillForDanger }: { readonly running?: boolean; readonly tone: Tone; readonly label: string; readonly pillForDanger?: boolean }) => {
  if (running) return <HRow><Spinner label={label} labelHidden /><Text size="xs" weight="semibold" tone="neutral">{label}</Text></HRow>;
  return pillForDanger && tone === "danger" ? <Badge tone="danger">{label}</Badge> : <Text size="xs" weight="semibold" tone={tone}>{label}</Text>;
};

interface PageTabsProps<Id extends string> { readonly label: string; readonly value: Id; readonly tabs: readonly (readonly [Id, string])[]; readonly onChange: (id: Id) => void; readonly children: OrcaNode }
/** Tabs that change the page below. The keyboard and screen readers know them, and the accent color stays for actions. */
export const PageTabs = <Id extends string>({ label, value, tabs, onChange, children }: PageTabsProps<Id>) => (
  <Tabs label={label} value={value} onChange={(id) => onChange(id as Id)}>
    {tabs.map(([id, name]) => <Tab key={id} value={id} label={name}>{id === value ? children : null}</Tab>)}
  </Tabs>
);

/** A choice between values. */
export interface Segment { readonly id: string; readonly label: string; readonly active: boolean; readonly disabled?: boolean; readonly onPress: () => void }
export const Segmented = ({ columns = 2, items }: { readonly columns?: 1 | 2 | 3 | 4; readonly items: readonly Segment[] }) => (
  <Box columns={columns} gap="xs" padding="xs" radius="md" background="muted">
    {items.map(({ id, label, active, disabled, onPress }) => (
      <Button key={id} variant={active ? "solid" : "ghost"} tone={active ? "accent" : "neutral"} size="xs" {...(disabled !== undefined ? { disabled } : {})} onPress={onPress}>{label}</Button>
    ))}
  </Box>
);

interface BtnProps { readonly v?: "solid" | "outline" | "ghost"; readonly tone?: Tone; readonly icon?: IconName; readonly tip?: string; readonly disabled?: boolean; readonly onPress: () => void; readonly children?: OrcaTextNode }
export const Btn = ({ v = "ghost", tone, icon, tip, disabled, onPress, children }: BtnProps) => (
  <Button size="xs" variant={v} {...(tone ? { tone } : {})} {...(icon ? { icon } : {})} {...(tip ? { tooltip: tip } : {})} {...(disabled !== undefined ? { disabled } : {})} onPress={onPress}>{children}</Button>
);
interface GhostIconProps { readonly icon: IconName; readonly label: string; readonly tooltip?: string; readonly size?: "xs" | "sm"; readonly disabled?: boolean; readonly onPress: () => void }
export const GhostIcon = ({ icon, label, tooltip = label, size = "xs", disabled, onPress }: GhostIconProps) => (
  <IconButton icon={icon} label={label} tooltip={tooltip} size={size} variant="ghost" {...(disabled !== undefined ? { disabled } : {})} onPress={onPress} />
);

export const RelTime = ({ at, locale, localePref = "auto" }: { readonly at: string; readonly locale: SupportedLocale; readonly localePref?: LocalePreference }) => {
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return <Text size="xs" muted>—</Text>;
  if (shouldUseNativeRelativeTime(locale, env?.locale, localePref)) return <Text size="xs" muted><RelativeTime at={ms} format="short" muted /></Text>;
  return <Text size="xs" muted>{formatRelativeTimeCompact(ms, locale)}</Text>;
};
