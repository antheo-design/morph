import { useMemo, useState } from 'react';
import styles from './product-grid.module.css';

interface Product {
  id: string;
  name: string;
  price: number;
  was?: number;
  image: string;
}

const PRODUCTS: Product[] = [
  { id: 'mug', name: 'Stoneware mug', price: 18, image: 'https://example.com/mug.jpg' },
  { id: 'lamp', name: 'Desk lamp', price: 64, was: 80, image: 'https://example.com/lamp.jpg' },
  { id: 'tote', name: 'Canvas tote', price: 24, image: 'https://example.com/tote.jpg' },
  { id: 'vase', name: 'Glass vase', price: 39, was: 52, image: 'https://example.com/vase.jpg' },
];

const money = (value: number) => `$${value.toFixed(2)}`;

export default function ProductGrid({ products = PRODUCTS, onLike }: { products?: Product[]; onLike?: (id: string, liked: boolean) => void }) {
  const [sort, setSort] = useState<'featured' | 'low' | 'high'>('featured');
  const [liked, setLiked] = useState<string[]>([]);

  const shown = useMemo(() => {
    if (sort === 'featured') return products;
    return [...products].sort((a, b) => (sort === 'low' ? a.price - b.price : b.price - a.price));
  }, [products, sort]);

  const toggle = (id: string) => {
    const has = liked.includes(id);
    setLiked(has ? liked.filter((l) => l !== id) : [...liked, id]);
    onLike?.(id, !has);
  };

  return (
    <div>
      <div className={styles.toolbar}>
        <span>{products.length} products</span>
        <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="featured">Featured</option>
          <option value="low">Price: low to high</option>
          <option value="high">Price: high to low</option>
        </select>
      </div>
      <div className={styles.grid}>
        {shown.map((product) => {
          const on = liked.includes(product.id);
          return (
            <div key={product.id} className={styles.card}>
              <img src={product.image} alt={product.name} loading="lazy" />
              {product.was ? <span className={styles.sale}>Sale</span> : null}
              <button type="button" className={styles.like} aria-pressed={on} aria-label={`Like ${product.name}`} onClick={() => toggle(product.id)}>
                {on ? '♥' : '♡'}
              </button>
              <div className={styles.info}>
                <h3 className={styles.name}>{product.name}</h3>
                <p className={styles.price}>
                  {money(product.price)}
                  {product.was && <s>{money(product.was)}</s>}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
