import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { forgotPassword, resetPassword } from "../../api";

export function ForgotPassword() {
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      const res = await forgotPassword(email);
      setMessage(res.message || "OTP sent successfully.");
      setStep(2);
    } catch (err: any) {
      setError(err.message || "Failed to send OTP.");
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      await resetPassword({ email, otp, new_password: newPassword });
      setMessage("Password reset successfully. You can now login.");
      setTimeout(() => navigate("/login"), 2000);
    } catch (err: any) {
      setError(err.message || "Failed to reset password.");
    } finally {
      setLoading(false);
    }
  };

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
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold mb-2">Reset Password</h1>
          <p className="text-sm text-gray-500">
            {step === 1 ? "Enter your email to receive an OTP." : "Enter the 6-digit OTP and your new password."}
          </p>
        </div>

        {error && <p className="text-red-500 text-sm mb-4 text-center">{error}</p>}
        {message && <p className="text-green-600 text-sm mb-4 text-center">{message}</p>}

        {step === 1 ? (
          <form onSubmit={handleSendOtp} className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-semibold text-gray-800">Email</label>
              <input
                type="email"
                placeholder="Your Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#00c875] transition-all"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#00c875] hover:bg-[#00b067] text-white font-bold py-3.5 rounded-xl mt-4 transition-all active:scale-[0.98] disabled:opacity-70"
            >
              {loading ? "SENDING..." : "SEND OTP"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetPassword} className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-semibold text-gray-800">OTP Code</label>
              <input
                type="text"
                placeholder="6-digit OTP"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                maxLength={6}
                required
                className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#00c875] transition-all text-center tracking-widest font-bold"
              />
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-sm font-semibold text-gray-800">New Password</label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  placeholder="New Password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={6}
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

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#00c875] hover:bg-[#00b067] text-white font-bold py-3.5 rounded-xl mt-4 transition-all active:scale-[0.98] disabled:opacity-70"
            >
              {loading ? "RESETTING..." : "RESET PASSWORD"}
            </button>
          </form>
        )}

        <div className="text-center mt-8 flex flex-col gap-3">
          <p className="text-sm text-gray-600">
            Remembered your password? <Link to="/login" className="font-semibold text-[#00c875]">Back to Login</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
