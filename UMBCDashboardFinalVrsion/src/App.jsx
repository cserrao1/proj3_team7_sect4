import { Routes, Route, Outlet } from "react-router-dom";
import { AuthProvider } from "./AuthContext";
import Navigation from "./components/Navigation";
import Homepage from "./pages/Homepage";
import FAQ from "./pages/FAQ";
import Contact from "./pages/Contact";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import VerifyEmail from "./pages/VerifyEmail";
import Dashboard from "./pages/Dashboard";
import GuestSummary from "./pages/GuestSummary";

// Shared layout: the nav bar is rendered once and every page appears below it.
function Layout() {
  return (
    <>
      <Navigation />
      <Outlet />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Homepage />} />
          <Route path="/faq" element={<FAQ />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/guest" element={<GuestSummary />} />
        </Route>
        <Route path="/dashboard" element={<Dashboard />} />
      </Routes>
    </AuthProvider>
  );
}
