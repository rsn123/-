import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'Кой яде банана? — публичните пари на България',
  description:
    'Агрегирана информация кой получава публични средства в България: обществени поръчки, еврофондове, субсидии. Всяка цифра води към официалния документ.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="bg">
      <body>
        <header className="site">
          <div className="inner">
            <Link href="/" className="logo">🍌 Кой яде банана?</Link>
            <nav className="main">
              <Link href="/">Начало</Link>
              <Link href="/karta">Карта</Link>
              <Link href="/search">Търсене</Link>
              <Link href="/metodologia">Методология</Link>
            </nav>
          </div>
        </header>
        <main className="container">{children}</main>
        <footer className="site">
          <p>
            Данните идват автоматично от официалните отворени данни на ЦАИС ЕОП
            (Агенция по обществени поръчки). Всеки договор има препратка към
            първоизточника. Платформата показва проверими факти и статистики, не
            твърди нарушения — изводите са на читателя.
          </p>
        </footer>
      </body>
    </html>
  );
}
