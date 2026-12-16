import { Shell, type ShellProps } from './shell-internals';
export function TopNavShell(props: ShellProps) { return <Shell {...props} mode="top" />; }
export type { ShellProps, NavItem } from './shell-internals';
