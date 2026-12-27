import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import Navbar from '../components/layout/Navbar';
import Footer from '../components/layout/Footer';

const SPLIT_SCROLL_ROUTES = ['/match/demo', '/real-matches'];

export default function MainLayout({ children }) {
  const { pathname } = useLocation();
  const isSplitScrollPage = SPLIT_SCROLL_ROUTES.includes(pathname);

  useEffect(() => {
    if (!isSplitScrollPage) {
      document.documentElement.classList.remove('split-scroll-active');
      document.body.classList.remove('split-scroll-active');
      return undefined;
    }

    document.documentElement.classList.add('split-scroll-active');
    document.body.classList.add('split-scroll-active');
    return () => {
      document.documentElement.classList.remove('split-scroll-active');
      document.body.classList.remove('split-scroll-active');
    };
  }, [isSplitScrollPage]);

  return (
    <div
      className={`min-h-screen flex flex-col bg-[#0b0f0d] text-zinc-100 ${
        isSplitScrollPage ? 'lg:fixed lg:inset-0 lg:h-screen lg:overflow-hidden' : ''
      }`}
    >
      <Navbar />
      <main
        className={`flex-1 ${
          isSplitScrollPage ? 'lg:min-h-0 lg:overflow-hidden' : ''
        }`}
      >
        {children}
      </main>
      {isSplitScrollPage ? (
        <div className="lg:hidden">
          <Footer />
        </div>
      ) : (
        <Footer />
      )}
    </div>
  );
}
