import type { CodeAppHostRuntime } from './host-contract';
import { CodeAppProvider } from '@/code-app';
import App from './App';
import './styles/app.css';

export default function Main({ runtime }: { runtime: CodeAppHostRuntime }) {
  return <CodeAppProvider runtime={runtime}><App /></CodeAppProvider>;
}
