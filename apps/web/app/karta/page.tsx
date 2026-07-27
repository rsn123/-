import type { Metadata } from 'next';
import MunicipalityMap from './map';

export const metadata: Metadata = {
  title: 'Карта на общините — Кой яде банана?',
  description: 'Възложени публични средства и банан-индекс по общини в България.',
};

export default function KartaPage() {
  return (
    <>
      <h1>Карта на общините</h1>
      <p className="sub">
        Обществени поръчки, възложени от общинските администрации (2020–днес), и
        банан-индекс на всяка община. Кликни община за пълния профил.
      </p>
      <MunicipalityMap />
    </>
  );
}
