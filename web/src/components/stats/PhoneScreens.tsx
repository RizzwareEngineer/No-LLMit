import { TILES, type Tile, WINDOW } from '@/components/paging/screenOrder';

export function PhoneScreens({ children }: { children: (tile: Tile) => React.ReactNode }) {
  return (Object.keys(TILES) as Tile[]).map((tile, i) => (
    <section key={tile} id={tile} data-screen aria-label={TILES[tile]} className={WINDOW}>
      {i === 0 && <div id="stats" aria-hidden className="absolute top-0" />}
      {children(tile)}
    </section>
  ));
}
