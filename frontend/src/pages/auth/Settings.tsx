import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { updatePassword as apiUpdatePassword } from "../../api";
import { useNavigate } from "react-router-dom";

export function Settings() {
  const { user, deleteAccount, logout } = useAuth();
  const navigate = useNavigate();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiUpdatePassword({ old_password: oldPassword, new_password: newPassword });
      setMsg("Password updated successfully.");
      setError("");
      setOldPassword("");
      setNewPassword("");
    } catch (err: any) {
      setError(err.message || "Failed to update password.");
      setMsg("");
    }
  };

  const handleDelete = async () => {
    if (confirm("Are you sure you want to delete your account? This action cannot be undone.")) {
      await deleteAccount();
      navigate("/login");
    }
  };

  return (
    <div className="max-w-2xl mx-auto my-8 px-4 sm:px-6">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 mb-2">Account Settings</h1>
        <p className="text-gray-600">Logged in as: <span className="font-medium text-gray-900">{user?.email}</span></p>
      </div>
      
      <div className="bg-white rounded-2xl border border-gray-200 p-6 sm:p-8 mb-8 shadow-sm">
        <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
          Update Password
        </h3>
        
        {error && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 text-red-600 text-sm">
            {error}
          </div>
        )}
        {msg && (
          <div className="mb-6 p-4 rounded-xl bg-green-50 border border-green-200 text-green-700 text-sm">
            {msg}
          </div>
        )}
        
        <form onSubmit={handleUpdatePassword} className="space-y-5">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Old Password</label>
            <input 
              type="password" 
              placeholder="Enter current password" 
              value={oldPassword} 
              onChange={e => setOldPassword(e.target.value)} 
              required 
              className="w-full bg-gray-50 border border-gray-300 rounded-xl px-4 py-3 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all" 
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">New Password</label>
            <input 
              type="password" 
              placeholder="Enter new password" 
              value={newPassword} 
              onChange={e => setNewPassword(e.target.value)} 
              required 
              className="w-full bg-gray-50 border border-gray-300 rounded-xl px-4 py-3 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all" 
            />
          </div>
          <button 
            type="submit" 
            className="w-full sm:w-auto mt-2 px-6 py-3 bg-yellow-400 hover:bg-yellow-700  text-white font-medium rounded-xl transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 shadow-sm"
          >
            Update Password
          </button>
        </form>
      </div>

      <div className="bg-red-50 rounded-2xl border border-red-200 p-6 sm:p-8 mb-8 shadow-sm">
        <h3 className="text-xl font-semibold text-red-600 mb-2">Danger Zone</h3>
        <p className="text-red-700 text-sm mb-6">Once you delete your account, there is no going back. Please be certain.</p>
        <button 
          onClick={handleDelete} 
          className="px-6 py-3 bg-white hover:bg-red-50 text-red-600 font-medium rounded-xl border border-red-200 hover:border-red-300 transition-all focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
        >
          Delete Account
        </button>
      </div>
    </div>
  );
}
