import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { Link, useNavigate } from "react-router-dom";

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await login({ email, password });
      navigate("/");
    } catch (err: any) {
      setError(err.message || "Invalid credentials. Please try again.");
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
          <h1 className="text-2xl font-bold mb-2">Sign In</h1>
          <p className="text-sm text-gray-500">Please enter the details below to continue.</p>
        </div>
        
        {error && <p className="text-red-500 text-sm mb-4 text-center">{error}</p>}
        
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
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
          
          <div className="flex flex-col gap-2">
            <div className="flex justify-between items-center">
              <label className="text-sm font-semibold text-gray-800">Password</label>
              <Link to="/forgot-password" className="text-xs font-semibold text-[#00c875]">Forgot Password ?</Link>
            </div>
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
          
          <button 
            type="submit" 
            className="w-full bg-[#00c875] hover:bg-[#00b067] text-white font-bold py-3.5 rounded-xl mt-4 transition-all active:scale-[0.98]"
          >
            LOGIN
          </button>
        </form>
        
        <div className="text-center mt-8 flex flex-col gap-3">
          <p className="text-sm text-gray-600">
            New Here? <Link to="/signup" className="font-semibold text-[#00c875]">Create Account</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
