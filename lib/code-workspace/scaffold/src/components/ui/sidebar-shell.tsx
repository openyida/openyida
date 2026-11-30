import { Shell, type ShellProps } from './shell-internals';
export function SidebarShell(props: ShellProps) { return <Shell {...props} mode="side" />; }
export type { ShellProps, NavItem } from './shell-internals';
