import { Outlet } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { Navbar } from '../components/Navbar';
import { OfflineIndicator } from '../components/OfflineIndicator';

export function MainLayout() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7FA] text-[#526170]">
      <Navbar />
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer />
      <OfflineIndicator />
    </div>
  );
}
