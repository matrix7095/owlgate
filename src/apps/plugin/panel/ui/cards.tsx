import { Badge, Box, Image, Row, Stack, Switch, Text, type OrcaNode } from "orca";
import type { Tone } from "../format/status.js";
import { abbreviateHomePath } from "../format/values.js";
import { GhostIcon, Grow, HRow, Muted, NoShrink, SplitRow } from "./layout.js";

export const OWLGATE_ICON_PATH = "assets/icon.png";
const CARD_BASE = { direction: "column", gap: "xs", border: true, padding: "sm" } as const;
export const PICKER_BOX = { ...CARD_BASE, radius: "sm", background: "card" } as const;
export const RESULT_BOX = { ...CARD_BASE, radius: "sm", background: "muted" } as const;

export const BrandIcon = ({ src, size = 16 }: { readonly src: string | null; readonly size?: number }) =>
  !src ? null : <Box width={size} height={size} shrink={false} align="center" justify="center"><Image src={src} alt="" size="full" fit="contain" /></Box>;

export const SysRow = ({ label, right }: { readonly label: string; readonly right: OrcaNode }) => (
  <Row align="center" gap="sm">
    <Box width={88} shrink={false}><Muted>{label}</Muted></Box>
    <Grow>{typeof right === "string" ? <Text size="xs" truncate>{right}</Text> : right}</Grow>
  </Row>
);
/** One block of the settings. Every block of a page has the same frame. */
export const SectionCard = ({ children }: { readonly children?: OrcaNode }) => <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border>{children}</Box>;
export const SysCard = ({ title, right, children }: { readonly title: string; readonly right?: OrcaNode; readonly children?: OrcaNode }) => (
  <SectionCard>
    <SplitRow><Text size="sm" weight="semibold">{title}</Text>{right ? <NoShrink>{right}</NoShrink> : null}</SplitRow>
    {children}
  </SectionCard>
);
interface SwitchRowProps {
  /** The name of the setting. The switch tells by itself whether it is on. */ readonly label: string; readonly checked: boolean; readonly disabled?: boolean; readonly onChange: (isOn: boolean) => void;
  /** What the setting does: on the info button, and below the row when the owner opens it. */ readonly info?: { readonly label: string; readonly about: string; readonly isOpen: boolean; readonly onToggle: () => void };
}
/** A setting that is on or off: its name on the left, the switch on the right, then the info button. */
export const SwitchRow = ({ label, checked, disabled, onChange, info }: SwitchRowProps) => (
  <>
    <HRow>
      <Grow><Switch label={label} checked={checked} {...(disabled !== undefined ? { disabled } : {})} onChange={onChange} /></Grow>
      {info ? <GhostIcon icon="info" label={info.label} tooltip={info.about} onPress={info.onToggle} /> : null}
    </HRow>
    {info?.isOpen ? <Muted>{info.about}</Muted> : null}
  </>
);

interface IconTitleRowProps {
  readonly icon: string | null; readonly title: string; readonly titleSize?: "xs" | "sm"; readonly titleWeight?: "regular" | "medium" | "semibold";
  readonly badge?: string; readonly badgeTone?: Tone; readonly meta?: string | null; readonly warnMeta?: string | null; readonly right?: OrcaNode;
}
export const IconTitleRow = ({ icon, title, titleSize = "sm", titleWeight = "semibold", badge, badgeTone = "neutral", meta, warnMeta, right }: IconTitleRowProps) => (
  <SplitRow>
    <Grow>
      <HRow>
        <BrandIcon src={icon} />
        <Grow>
          <Stack gap="none">
            <HRow wrap><Text size={titleSize} weight={titleWeight} truncate>{title}</Text>{badge ? <Badge tone={badgeTone}>{badge}</Badge> : null}</HRow>
            {warnMeta ? <HRow><Muted truncate>{meta ?? ""}</Muted><NoShrink><Text size="xs" tone="warning">{`· ${warnMeta}`}</Text></NoShrink></HRow> : meta ? <Muted truncate>{meta}</Muted> : null}
          </Stack>
        </Grow>
      </HRow>
    </Grow>
    {right ?? null}
  </SplitRow>
);

export const CopyPathRow = ({ label, fullPath, emptyText, copyLabel, onCopy }: { readonly label: string; readonly fullPath: string | null; readonly emptyText: string; readonly copyLabel: string; readonly onCopy: (fullPath: string) => void }) => (
  <SplitRow>
    <NoShrink><Muted>{label}</Muted></NoShrink>
    <Grow>
      <Row justify="end" align="center" gap="xs">
        <Grow><Text size="xs" muted={!fullPath} truncate>{fullPath ? abbreviateHomePath(fullPath) : emptyText}</Text></Grow>
        {fullPath ? <GhostIcon icon="copy" label={copyLabel} onPress={() => onCopy(fullPath)} /> : null}
      </Row>
    </Grow>
  </SplitRow>
);

/** The names decide first. After that the model tells more than the agent, because one agent can run many brands. */
export function modelIconPath(agent: string, model: string, isDark: boolean): string | null {
  const agentKey = agent.trim().toLowerCase(), modelKey = model.trim().toLowerCase(), themed = (brand: string) => `assets/icons/${brand}-${isDark ? "dark" : "light"}.png`;
  if (agentKey === "antigravity") return "assets/icons/antigravity.png";
  if (agentKey === "claude" || /claude|opus|sonnet|haiku/.test(modelKey)) return "assets/icons/claude.png";
  if (agentKey === "codex" || /gpt|codex|(?:^|[/-])o[134](?:$|[.-])/.test(modelKey)) return themed("openai");
  const brand = ["gemini", "deepseek", "qwen"].find((name) => modelKey.includes(name));
  if (brand) return `assets/icons/${brand}.png`;
  if (agentKey === "grok" || modelKey.includes("grok")) return themed("grok");
  return agentKey === "opencode" || agentKey === "pi" ? themed(agentKey) : null;
}
