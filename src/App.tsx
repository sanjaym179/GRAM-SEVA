import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { MainLayout } from './layouts/MainLayout';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { FileComplaintPage } from './pages/FileComplaintPage';
import { HomePage } from './pages/HomePage';
import { TrackComplaintPage } from './pages/TrackComplaintPage';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<MainLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/file-complaint" element={<FileComplaintPage />} />
            <Route path="/track" element={<TrackComplaintPage />} />
            <Route path="/admin" element={<AdminDashboardPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
