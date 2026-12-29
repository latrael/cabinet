import katex from 'katex';
import 'katex/dist/katex.min.css';

/** An equation as HTML. A mistake in it shows the source in the alert colour instead of failing. */
export function mathHtml(tex: string, display: boolean): string {
  return katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false, errorColor: 'var(--color-alert)', strict: false, trust: false });
}
