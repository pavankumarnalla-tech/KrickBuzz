import { Routes, Route } from 'react-router-dom';
import MainLayout from '../layouts/MainLayout';
import ScrollToTop from '../components/common/ScrollToTop';
import ProtectedRoute from '../components/auth/ProtectedRoute';
import LandingPage from '../pages/LandingPage';
import LoginPage from '../pages/LoginPage';
import SignupPage from '../pages/SignupPage';
import MatchDemoPage from '../pages/MatchDemoPage';
import RealMatchesPage from '../pages/RealMatchesPage';

export default function AppRoutes() {
  return (
    <MainLayout>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/real-matches" element={<RealMatchesPage />} />
        <Route
          path="/match/demo"
          element={
            <ProtectedRoute>
              <MatchDemoPage />
            </ProtectedRoute>
          }
        />
      </Routes>
    </MainLayout>
  );
}
