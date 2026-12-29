/** What Swiper's style says of its boxes, as far as it shows: `import 'swiper/css'` is a sheet of the package. */
export const SWIPER_SHEET = `
.swiper { display: block; position: relative; z-index: 1; overflow: hidden; margin-left: auto; margin-right: auto; }
.swiper-wrapper { display: flex; position: relative; z-index: 1; width: 100%; height: 100%; }
.swiper-vertical > .swiper-wrapper { flex-direction: column; }
.swiper-slide { display: block; position: relative; flex-shrink: 0; width: 100%; height: 100%; }

.swiper-slide-shadow, .swiper-slide-shadow-left, .swiper-slide-shadow-right, .swiper-slide-shadow-top, .swiper-slide-shadow-bottom { position: absolute; left: 0; top: 0; width: 100%; height: 100%; z-index: 10; pointer-events: none; }
.swiper-slide-shadow { background-color: rgba(0, 0, 0, 0.15); }
.swiper-slide-shadow-left { background-image: linear-gradient(to left, rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0)); }
.swiper-slide-shadow-right { background-image: linear-gradient(to right, rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0)); }
.swiper-slide-shadow-top { background-image: linear-gradient(to top, rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0)); }
.swiper-slide-shadow-bottom { background-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0)); }

.swiper-pagination { position: absolute; z-index: 10; text-align: center; }
.swiper-pagination-bullets { display: flex; justify-content: center; align-items: center; }
.swiper-pagination-fraction, .swiper-pagination-custom, .swiper-pagination-bullets.swiper-pagination-horizontal { left: 0; width: 100%; top: var(--swiper-pagination-top, auto); bottom: var(--swiper-pagination-bottom, 8px); }
.swiper-pagination-bullet { display: block; width: var(--swiper-pagination-bullet-width, var(--swiper-pagination-bullet-size, 8px)); height: var(--swiper-pagination-bullet-height, var(--swiper-pagination-bullet-size, 8px)); border-radius: var(--swiper-pagination-bullet-border-radius, 50%); background-color: var(--swiper-pagination-bullet-inactive-color, #000); opacity: var(--swiper-pagination-bullet-inactive-opacity, 0.2); }
.swiper-pagination-bullet-active { background-color: var(--swiper-pagination-color, var(--swiper-theme-color, #007aff)); opacity: var(--swiper-pagination-bullet-opacity, 1); }
.swiper-pagination-horizontal.swiper-pagination-bullets .swiper-pagination-bullet { margin: 0 var(--swiper-pagination-bullet-horizontal-gap, 4px); }
.swiper-pagination-fraction { color: var(--swiper-pagination-fraction-color, inherit); }
.swiper-pagination-progressbar { position: absolute; background-color: var(--swiper-pagination-progressbar-bg-color, rgba(0, 0, 0, 0.25)); }
.swiper-pagination-progressbar.swiper-pagination-horizontal { left: 0; top: 0; width: 100%; height: var(--swiper-pagination-progressbar-size, 4px); }
.swiper-pagination-progressbar-fill { display: block; position: absolute; left: 0; top: 0; width: 100%; height: 100%; background-color: var(--swiper-pagination-color, var(--swiper-theme-color, #007aff)); }

.swiper-button { margin: 0; border: 0; padding: 0; background: none; }
.swiper-button-prev, .swiper-button-next { display: flex; position: absolute; z-index: 10; align-items: center; justify-content: center; top: var(--swiper-navigation-top-offset, 50%); width: calc(var(--swiper-navigation-size, 44px) / 44 * 27); height: var(--swiper-navigation-size, 44px); margin-top: calc(0px - var(--swiper-navigation-size, 44px) / 2); color: var(--swiper-navigation-color, var(--swiper-theme-color, #007aff)); }
.swiper-button-prev { left: var(--swiper-navigation-sides-offset, 10px); }
.swiper-button-next { right: var(--swiper-navigation-sides-offset, 10px); }
.swiper-button-disabled { opacity: 0.35; pointer-events: none; }
.swiper-button-lock { display: none; }
.swiper-navigation-icon { width: 100%; height: 100%; }

.swiper-scrollbar { position: relative; border-radius: var(--swiper-scrollbar-border-radius, 10px); background-color: var(--swiper-scrollbar-bg-color, rgba(0, 0, 0, 0.1)); }
.swiper-scrollbar-horizontal { position: absolute; z-index: 50; left: var(--swiper-scrollbar-sides-offset, 1%); bottom: var(--swiper-scrollbar-bottom, 4px); width: calc(100% - 2 * var(--swiper-scrollbar-sides-offset, 1%)); height: var(--swiper-scrollbar-size, 4px); }
.swiper-scrollbar-drag { position: relative; left: 0; top: 0; width: 100%; height: 100%; border-radius: var(--swiper-scrollbar-border-radius, 10px); background-color: var(--swiper-scrollbar-drag-bg-color, rgba(0, 0, 0, 0.5)); }
`;
