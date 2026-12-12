import {
  Badge, Box, Button, IconButton, Image, Row, Stack, Text,
  type IconName, type OrcaNode, type OrcaTextNode,
} from "orca";
import { abbreviateHomePath } from "./format.js";
import { Chip } from "./timeline.js";

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
export interface NoticeView {
  readonly tone: Tone;
  readonly title?: string;
  readonly text: string;
}

export const OWLGATE_ICON_PATH = "assets/icon.png";
export const GLOBAL_SCOPE = "__global__";

export const CARD_BASE = { direction: "column", gap: "xs", border: true, padding: "sm" } as const;
export const PICKER_BOX = { ...CARD_BASE, radius: "sm", background: "card" } as const;
export const RESULT_BOX = { ...CARD_BASE, radius: "sm", background: "muted" } as const;

export const Grow = (p: { readonly children?: OrcaNode }) => <Box grow minWidth={0}>{p.children}</Box>;
export const NoShrink = (p: { readonly children?: OrcaNode }) => <Box shrink={false}>{p.children}</Box>;
export const HRow = (p: { readonly wrap?: boolean; readonly children?: OrcaNode }) => (
  <Row gap="xs" align="center" {...(p.wrap ? { wrap: true } : {})}>{p.children}</Row>
);
export const SplitRow = (p: {
  readonly align?: "start" | "center" | "end";
  readonly gap?: "xs" | "sm";
  readonly wrap?: boolean;
  readonly children?: OrcaNode;
}) => (
  <Row justify="between" align={p.align ?? "center"} gap={p.gap ?? "xs"} {...(p.wrap ? { wrap: true } : {})}>
    {p.children}
  </Row>
);
export const GhostIcon = (p: {
  readonly icon: IconName;
  readonly label: string;
  readonly tooltip?: string;
  readonly size?: "xs" | "sm";
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) => (
  <IconButton
    icon={p.icon}
    label={p.label}
    tooltip={p.tooltip ?? p.label}
    size={p.size ?? "xs"}
    variant="ghost"
    {...(p.disabled !== undefined ? { disabled: p.disabled } : {})}
    onPress={p.onPress}
  />
);
export const BrandIcon = (p: { readonly src: string | null; readonly size?: number }) =>
  !p.src ? null : (
    <Box width={p.size ?? 16} height={p.size ?? 16} shrink={false} align="center" justify="center">
      <Image src={p.src} alt="" size="full" fit="contain" />
    </Box>
  );
export const StatusPill = (p: { readonly tone: Tone; readonly label: string }) => <Chip {...p} pill />;
export const Muted = (p: { readonly truncate?: boolean; readonly children?: OrcaNode }) => (
  <Text size="xs" muted {...(p.truncate ? { truncate: true } : {})}>{p.children}</Text>
);
export const Btn = (p: {
  readonly key?: string | number;
  readonly v?: "solid" | "outline" | "ghost";
  readonly tone?: Tone;
  readonly icon?: IconName;
  readonly tip?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly children?: OrcaTextNode;
}) => (
  <Button
    {...(p.key !== undefined ? { key: p.key } : {})}
    size="xs"
    variant={p.v ?? "ghost"}
    {...(p.tone ? { tone: p.tone } : {})}
    {...(p.icon ? { icon: p.icon } : {})}
    {...(p.tip ? { tooltip: p.tip } : {})}
    {...(p.disabled !== undefined ? { disabled: p.disabled } : {})}
    onPress={p.onPress}
  >
    {p.children}
  </Button>
);
export const SysRow = (p: { readonly label: string; readonly right: OrcaNode }) => (
  <Row align="center" gap="sm">
    <Box width={88} shrink={false}><Muted>{p.label}</Muted></Box>
    <Grow>{typeof p.right === "string" ? <Text size="xs" truncate>{p.right}</Text> : p.right}</Grow>
  </Row>
);
export const SysCard = (p: { readonly title: string; readonly right?: OrcaNode; readonly children?: OrcaNode }) => (
  <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border>
    <SplitRow>
      <Text size="sm" weight="semibold">{p.title}</Text>
      {p.right ? <NoShrink>{p.right}</NoShrink> : null}
    </SplitRow>
    {p.children}
  </Box>
);
export const IconTitleRow = (p: {
  readonly icon: string | null;
  readonly title: string;
  readonly titleSize?: "xs" | "sm";
  readonly titleWeight?: "regular" | "medium" | "semibold";
  readonly badge?: string;
  readonly badgeTone?: Tone;
  readonly meta?: string | null;
  readonly warnMeta?: string | null;
  readonly right?: OrcaNode;
}) => (
  <SplitRow>
    <Grow>
      <HRow>
        <BrandIcon src={p.icon} size={16} />
        <Grow>
          <Stack gap="none">
            <HRow>
              <Text size={p.titleSize ?? "sm"} weight={p.titleWeight ?? "semibold"} truncate>{p.title}</Text>
              {p.badge ? <Badge tone={p.badgeTone ?? "neutral"}>{p.badge}</Badge> : null}
            </HRow>
            {p.meta || p.warnMeta ? (
              p.warnMeta ? (
                <HRow>
                  <Muted truncate>{p.meta ?? ""}</Muted>
                  <NoShrink><Text size="xs" tone="warning">{`· ${p.warnMeta}`}</Text></NoShrink>
                </HRow>
              ) : (
                <Muted truncate>{p.meta}</Muted>
              )
            ) : null}
          </Stack>
        </Grow>
      </HRow>
    </Grow>
    {p.right ?? null}
  </SplitRow>
);

export const CopyPathRow = (p: {
  readonly label: string;
  readonly fullPath: string | null;
  readonly emptyText: string;
  readonly copyLabel: string;
  readonly onCopy: (fullPath: string) => void;
}) => (
  <SplitRow>
    <NoShrink><Muted>{p.label}</Muted></NoShrink>
    <Grow>
      <Row justify="end" align="center" gap="xs">
        <Grow><Text size="xs" muted={!p.fullPath} truncate>{p.fullPath ? abbreviateHomePath(p.fullPath) : p.emptyText}</Text></Grow>
        {p.fullPath ? <GhostIcon icon="copy" label={p.copyLabel} onPress={() => p.onCopy(p.fullPath!)} /> : null}
      </Row>
    </Grow>
  </SplitRow>
);

export function modelIconPath(agent: string, model: string, isDark: boolean): string | null {
  const a = agent.trim().toLowerCase(), mdl = model.trim().toLowerCase();
  const themed = (base: string) => `assets/icons/${base}-${isDark ? "dark" : "light"}.png`;
  if (a === "antigravity") return "assets/icons/antigravity.png";
  if (a === "claude" || /claude|opus|sonnet|haiku/.test(mdl)) return "assets/icons/claude.png";
  if (a === "codex" || /gpt|codex|(?:^|[/-])o[134](?:$|[.-])/.test(mdl)) return themed("openai");
  for (const name of ["gemini", "deepseek", "qwen"] as const) if (mdl.includes(name)) return `assets/icons/${name}.png`;
  if (a === "grok" || mdl.includes("grok")) return themed("grok");
  if (a === "opencode") return themed("opencode");
  return a === "pi" ? themed("pi") : null;
}

export function buildManualUpgradeCmd(isLocal: boolean, platform: string | null, version: string): string {
  const cmd = `npm install -g owlgate@${version}`;
  if (isLocal) return cmd;
  if (platform === "win32") {
    return [
      `${cmd}; if ($LASTEXITCODE -eq 0) {`,
      `$p = (npm prefix -g); if ($LASTEXITCODE -eq 0 -and $p) {`,
      `$g = Join-Path $p 'owlgate.cmd';`,
      `$n = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source;`,
      `$nd = if ($n) { Split-Path -Parent $n } elseif (Test-Path -LiteralPath (Join-Path $p 'node.exe')) { $p } else { '' };`,
      `if ((Test-Path -LiteralPath $g -PathType Leaf) -and $nd) {`,
      `& $g version *> $null; if ($LASTEXITCODE -eq 0) {`,
      `$s = "$env:LOCALAPPDATA\\owlgate\\owlgate.cmd";`,
      `$b = "$env:LOCALAPPDATA\\owlgate\\bin\\owlgate.bundle.mjs";`,
      `$i = Get-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue;`,
      `$owned = ($null -eq $i) -or ((-not $i.PSIsContainer) -and -not ($i.Attributes -band [IO.FileAttributes]::ReparsePoint)`,
      `-and (@(Get-Content -LiteralPath $s) | Where-Object { $_ -eq 'rem owlgate-plugin-shim' }));`,
      `if ($owned) {`,
      `New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\\owlgate" *> $null;`,
      `$t = "$env:LOCALAPPDATA\\owlgate\\owlgate.new.cmd";`,
      `[IO.File]::WriteAllLines($t, [string[]]@('@echo off', 'rem owlgate-plugin-shim', 'setlocal', 'set "NODE_USE_ENV_PROXY=1"',`,
      `"set \`"PATH=$nd;%PATH%\`"", "call \`"$g\`" %*"), (New-Object Text.UTF8Encoding $false));`,
      `$ok = $false; if ($?) { $sp = $env:PATH; try {`,
      `$env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:SystemRoot\\System32"; & $t version *> $null; $ok = ($LASTEXITCODE -eq 0)`,
      `} finally { $env:PATH = $sp } };`,
      `if ($ok) { Move-Item -Force -LiteralPath $t -Destination $s;`,
      `if ($?) { Remove-Item -Force -ErrorAction SilentlyContinue $b } }`,
      `else { Remove-Item -Force -ErrorAction SilentlyContinue $t } }`,
      `elseif ((Test-Path -LiteralPath $s -PathType Leaf) -and (Test-Path -LiteralPath $b -PathType Leaf)) {`,
      `$bk = "$b.bak.$PID"; Move-Item -Force -LiteralPath $b -Destination $bk -ErrorAction SilentlyContinue;`,
      `if (Test-Path -LiteralPath $bk -PathType Leaf) { $ok = $false; $sp = $env:PATH; try {`,
      `$env:PATH = "$env:LOCALAPPDATA\\owlgate;$env:PATH"; $global:LASTEXITCODE = 1; & $s version *> $null; $ok = ($global:LASTEXITCODE -eq 0)`,
      `} catch { $ok = $false } finally { $env:PATH = $sp };`,
      `if ($ok) { Remove-Item -Force -ErrorAction SilentlyContinue $bk }`,
      `else { Move-Item -Force -LiteralPath $bk -Destination $b -ErrorAction SilentlyContinue } } } } } } }`,
    ].join(" ");
  }
  return [
    `${cmd} && { _g="$(npm prefix -g)/bin/owlgate";`,
    `_s="$HOME/.local/bin/owlgate";`,
    `_b="$HOME/.local/share/owlgate/bin/owlgate.bundle.mjs";`,
    `if [ -x "$_g" ] && "$_g" version >/dev/null 2>&1; then _r=0;`,
    `if [ ! -e "$_s" ] && [ ! -L "$_s" ]; then mkdir -p "$HOME/.local/bin" && ln -sf "$_g" "$_s" && _r=1;`,
    `elif [ -f "$_s" ] && [ ! -L "$_s" ] && grep -Fq '# owlgate-plugin-shim' "$_s" 2>/dev/null; then ln -sf "$_g" "$_s" && _r=1; fi;`,
    `if [ -f "$_b" ]; then if [ "$_r" = 1 ]; then`,
    `if PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1; then rm -f "$_b"; fi;`,
    `else _bk="$_b.bak.$$"; if mv "$_b" "$_bk" 2>/dev/null; then`,
    `if PATH="$HOME/.local/bin:$PATH" owlgate version >/dev/null 2>&1; then rm -f "$_bk";`,
    `else mv "$_bk" "$_b" 2>/dev/null || true; fi; fi; fi; fi; fi; }`,
  ].join(" ");
}
