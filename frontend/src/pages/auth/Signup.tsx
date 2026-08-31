import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { Link, useNavigate } from "react-router-dom";

export function Signup() {
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    try {
      await signup({ email, password, full_name: fullName });
      navigate("/");
    } catch (err: any) {
      setError(err.message || "Something went wrong. Please try again.");
    }
  };

  return (
    <div className="min-h-screen bg-white font-sans text-gray-900 flex flex-col items-center py-10 px-6">
      
      {/* Logos */}
      <div className="w-full max-w-sm flex items-center justify-center gap-3.5 mb-10 pt-4">
        <div className="flex items-center gap-2 font-extrabold text-2xl text-gray-800">
          <i className="fa-solid fa-id-card text-[#FACE1D] text-2xl"></i>
          BizScan
        </div>
        <div className="w-px h-8 bg-gray-300"></div>
        <img src={`${import.meta.env.BASE_URL}jsgif.png`} alt="JSGIF" className="h-9 object-contain" />
        <div className="w-px h-8 bg-gray-300"></div>
        <img src={`${import.meta.env.BASE_URL}jsgbnf.png`} alt="JSGBNF" className="h-9 object-contain" />
      </div>

      <div className="w-full max-w-sm flex flex-col">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold mb-2">Create Account</h1>
          <p className="text-sm text-gray-500">Register to get started.</p>
        </div>
        
        {error && <p className="text-red-500 text-sm mb-4 text-center">{error}</p>}
        
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <label className="text-sm font-semibold text-gray-800">Full Name</label>
            <input 
              type="text" 
              placeholder="Your Name" 
              value={fullName} 
              onChange={e => setFullName(e.target.value)} 
              className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#FACE1D] transition-all" 
            />
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-sm font-semibold text-gray-800">Email</label>
            <input 
              type="email" 
              placeholder="Your Email" 
              value={email} 
              onChange={e => setEmail(e.target.value)} 
              required 
              className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#FACE1D] transition-all" 
            />
          </div>
          
          <div className="flex flex-col gap-2">
            <label className="text-sm font-semibold text-gray-800">Password</label>
            <div className="relative">
              <input 
                type={showPassword ? "text" : "password"} 
                placeholder="Your Password" 
                value={password} 
                onChange={e => setPassword(e.target.value)} 
                required 
                className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#FACE1D] transition-all pr-12" 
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
          
          <div className="flex flex-col gap-2">
            <label className="text-sm font-semibold text-gray-800">Confirm Password</label>
            <div className="relative">
              <input 
                type={showPassword ? "text" : "password"} 
                placeholder="Confirm your Password" 
                value={confirmPassword} 
                onChange={e => setConfirmPassword(e.target.value)} 
                required 
                className="w-full bg-[#f4f6f9] px-4 py-3.5 rounded-xl text-sm outline-none placeholder-gray-400 focus:ring-2 focus:ring-[#FACE1D] transition-all pr-12" 
              />
            </div>
          </div>
          
          <button 
            type="submit" 
            className="w-full bg-[#FACE1D] hover:bg-[#e5b918] text-gray-900 font-bold py-3.5 rounded-xl mt-4 transition-all active:scale-[0.98]"
          >
            REGISTER
          </button>
        </form>
        
        <div className="text-center mt-8 flex flex-col gap-3">
          <p className="text-sm text-gray-600">
            Already have an account? <Link to="/login" className="font-semibold text-[#7C3AED]">Sign In</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
