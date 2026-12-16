import { useCodeApp } from '@/code-app';

export default function App() {
  const codeApp = useCodeApp();
  return <main className="mx-auto max-w-4xl p-6">
    <h1 className="text-2xl font-semibold">Hello World</h1>
    <p className="mt-3 text-muted-foreground">{codeApp.utils.getLoginUserName()}，欢迎使用 QW Build。</p>
  </main>;
}
