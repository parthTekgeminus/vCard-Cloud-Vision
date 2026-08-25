import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { Link, useNavigate } from "react-router-dom";

export function Signup() {
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    try {
      await signup({ email, password, full_name: fullName });
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || "Registration failed. Please try again.");
    }
  };

  if (success) {
    return (
      <div className="min-h-screen bg-white font-sans text-gray-900 flex flex-col items-center justify-center py-10 px-6">
        <div className="w-full max-w-sm flex items-center justify-center gap-4 mb-10 pt-4">
          <div className="flex items-center gap-2 font-bold text-xl text-gray-800">
            <i className="fa-solid fa-bolt text-[#00c875]"></i>
            vCard
          </div>
          <div className="w-px h-8 bg-gray-300"></div>
          <img src={`${import.meta.env.BASE_URL}tekgeminus-logo.svg`} alt="Tekgeminus" className="h-8 object-contain" />
          <div className="w-px h-8 bg-gray-300"></div>
          <img src={`${import.meta.env.BASE_URL}lmia-logo.png`} alt="LMIA" className="h-8 object-contain" />
        </div>
        <div className="w-full max-w-sm flex flex-col items-center text-center">
          <i className="fa-solid fa-envelope-circle-check text-[#00c875] text-5xl mb-4"></i>
          <h1 className="text-2xl font-bold mb-2">Check Your Email</h1>
          <p className="text-sm text-gray-500 mb-8">
            We've sent a verification link to <strong>{email}</strong>. Please verify your email address to continue.
          </p>
          <button
            onClick={() => navigate("/login")}
            className="w-full bg-[#00c875] hover:bg-[#00b067] text-white font-bold py-3.5 rounded-xl transition-all active:scale-[0.98]"
          >
            Go to Login
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white font-sans text-gray-900 flex flex-col items-center py-10 px-6">

      {/* Logos */}
      <div className="w-full max-w-sm flex items-center justify-center gap-4 mb-10 pt-4">
        <div className="flex items-center gap-2 font-bold text-xl text-gray-800">
          <i className="fa-solid fa-bolt text-[#00c875]"></i>
          vCard
        </div>
        <div className="w-px h-8 bg-gray-300"></div>
        <img src={`${import.meta.env.BASE_URL}tekgeminus-logo.svg`} alt="Tekgeminus" className="h-8 object-contain" />
        <div className="w-px h-8 bg-gray-300"></div>
        <img src={`${import.meta.env.BASE_URL}lmia-logo.png`} alt="LMIA" className="h-8 object-contain" />
      </div>

      <div className="w-full max-w-sm flex flex-col">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold mb-2">Create Account</h1>
          <p className="text-sm text-gray-500">Please fill in the details below to join.</p>
        </div>

        {error && <p className="text-red-500 text-sm mb-4 text-center">{error}</p>}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-800">Full Name</label>
            <input
              type="text"
              placeholder="Your Full Name"
              value={fullName}
              onChange={e => setFullName(e.target.value)}
              required
              className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#00c875] transition-all"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-800">Email</label>
            <input
              type="email"
              placeholder="Your Email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
              className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#00c875] transition-all"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-800">Password</label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                placeholder="Your Password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#00c875] transition-all pr-12"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-600 hover:text-gray-800"
              >
                <i className={`fa-regular ${showPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold text-gray-800">Confirm Password</label>
            <div className="relative">
              <input
                type={showConfirmPassword ? "text" : "password"}
                placeholder="Confirm Password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                required
                className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#00c875] transition-all pr-12"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-600 hover:text-gray-800"
              >
                <i className={`fa-regular ${showConfirmPassword ? 'fa-eye-slash' : 'fa-eye'}`}></i>
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="w-full bg-[#00c875] hover:bg-[#00b067] text-white font-bold py-3.5 rounded-xl mt-4 transition-all active:scale-[0.98]"
          >
            REGISTER
          </button>
        </form>

        <div className="text-center mt-6 flex flex-col gap-3">
          <p className="text-sm text-gray-600">
            Already have an Account? <Link to="/login" className="font-semibold text-[#00c875]">Sign In</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
