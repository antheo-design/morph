import './article.css';
const Quote = ({ by, children }: { by: string; children: React.ReactNode }) => <blockquote>{children}<cite>{by}</cite></blockquote>;
export function Article({ title, tags }: { title: string; tags: string[] }) {
  return (
    <article className="post">
      <h1>{title}</h1>
      <p className="lead">A short piece about <em>bread</em>.</p>
      <p>Start with <code>500 g</code> of flour and read <a href="https://example.com/water">the water guide</a> first.</p>
      <Quote by="An old baker"><p>Time does the work.</p><p>You only watch.</p></Quote>
      <figure><img src="https://example.com/loaf.jpg" alt="A loaf" width={320} height={200} /><figcaption>Day two</figcaption></figure>
      <hr />
      <ul className="tags">{tags.map((t) => <li key={t}>{t}</li>)}</ul>
    </article>
  );
}
