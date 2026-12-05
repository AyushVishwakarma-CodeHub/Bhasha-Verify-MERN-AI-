import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  CartesianGrid,
} from 'recharts';
import {
  ArrowLeft,
  ShieldAlert,
  Activity,
  Smartphone,
  Users,
  Clock,
  Trash2,
  FileWarning,
} from 'lucide-react';
import { adminApi, scansApi, userApi } from '../api/client';
import { useAuth } from '../context/useAuth';

export default function AdminDashboard() {
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();
  const [stats, setStats] = useState(null);
  const [users, setUsers] = useState([]);
  const [deletionRequests, setDeletionRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionBanner, setActionBanner] = useState('');
  const [activeSection, setActiveSection] = useState('overview');

  useEffect(() => {
    let cancelled = false;
    const loadDashboard = async () => {
      try {
        const scope = isAdmin ? 'global' : 'personal';
        const requests = [scansApi.getAnalytics(scope)];

        if (isAdmin) {
          requests.push(adminApi.getUsers(), adminApi.getDeletionRequests());
        }

        const results = await Promise.all(requests);
        if (cancelled) return;
        setStats(results[0].data.analytics);
        if (isAdmin && results[1]) setUsers(results[1].data.users || []);
        if (isAdmin && results[2])
          setDeletionRequests(results[2].data.requests || []);
      } catch (err) {
        if (!cancelled) {
          setError(
            err.response?.data?.error?.message || 'Failed to load dashboard data.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadDashboard();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const handleRequestDeletion = async () => {
    if (
      !window.confirm(
        'Are you sure you want to request account deletion? Your data will be removed within 72 hours.'
      )
    ) {
      return;
    }
    setError('');
    setActionBanner('');
    try {
      const res = await userApi.requestDelete();
      setActionBanner(res.data.message);
    } catch (err) {
      setError(
        err.response?.data?.error?.message ||
          'Failed to submit account deletion request.'
      );
    }
  };

  const handleDeleteUser = async (userId) => {
    if (
      !window.confirm(
        'WARNING: This will permanently delete the user and all their scan history. Proceed?'
      )
    ) {
      return;
    }
    setError('');
    setActionBanner('');
    try {
      const res = await adminApi.deleteUser(userId);
      if (res.data.success) {
        setUsers((prev) => prev.filter((u) => u.id !== userId));
        setDeletionRequests((prev) =>
          prev.map((req) =>
            req.userId === userId ? { ...req, status: 'completed' } : req
          )
        );
        setActionBanner(res.data.message);
      }
    } catch (err) {
      setError(
        err.response?.data?.error?.message || 'Failed to delete user.'
      );
    }
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: '2-digit',
    });
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-4 bg-dark">
        <Activity className="animate-spin text-neon-green" size={40} />
        <h2 className="text-white text-xl animate-pulse">
          {isAdmin ? 'Loading Admin Portal...' : 'Loading your analytical portal...'}
        </h2>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-4 bg-dark px-4 text-center">
        <p className="text-neon-red">{error || 'Failed to load dashboard.'}</p>
        <button
          type="button"
          onClick={() => navigate('/scanner')}
          className="text-neon-green underline"
        >
          Back to Scanner
        </button>
      </div>
    );
  }

  const pieData = [
    { name: 'Safe', value: stats.riskDistribution?.Safe || 0, color: '#00FF9F' },
    {
      name: 'Suspicious',
      value: stats.riskDistribution?.Suspicious || 0,
      color: '#FFC857',
    },
    { name: 'Scam', value: stats.riskDistribution?.Scam || 0, color: '#FF4D4D' },
  ];

  const barData = [
    {
      name: 'Text',
      count:
        (stats.sourceDistribution?.text || 0) +
        (stats.sourceDistribution?.whatsapp_text || 0),
    },
    {
      name: 'Audio',
      count:
        (stats.sourceDistribution?.audio || 0) +
        (stats.sourceDistribution?.whatsapp_audio || 0),
    },
  ];

  const timelineData = (stats.recentActivity || []).map((item) => {
    const [, month, day] = String(item.date || '').split('-');
    return {
      date: month && day ? `${month}/${day}` : item.date,
      count: item.count,
    };
  });

  const pendingDeletionCount = deletionRequests.filter(
    (r) => r.status === 'pending'
  ).length;

  const NAV_TABS = [
    { id: 'overview', label: 'Analytics', icon: Activity },
    ...(isAdmin
      ? [
          { id: 'users', label: 'Users', icon: Users, count: users.length },
          {
            id: 'deletion-requests',
            label: 'Deletion Requests',
            icon: FileWarning,
            count: pendingDeletionCount,
          },
        ]
      : []),
  ];

  return (
    <div className="min-h-screen p-4 md:p-8 lg:p-12 relative pb-20 bg-dark">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
        <button
          type="button"
          onClick={() => navigate('/scanner')}
          className="flex items-center gap-2 text-gray-400 hover:text-white transition-colors text-sm"
        >
          <ArrowLeft size={18} /> Back to Scanner
        </button>
        <span className="text-xs text-gray-500 font-mono">
          Signed in as {user?.email} ({user?.role})
        </span>
      </div>

      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6"
      >
        <h1 className="text-3xl md:text-5xl font-bold bg-gradient-to-r from-white to-gray-500 bg-clip-text text-transparent">
          {isAdmin ? 'Admin Portal' : 'My Analytics'}
        </h1>
        <p className="text-gray-400 mt-1 text-sm md:text-lg">
          {isAdmin
            ? 'Real-time platform monitoring & DPDP user governance.'
            : 'Your personal scan analytics & security insights.'}
        </p>
      </motion.div>

      {error && (
        <div
          role="alert"
          className="mb-6 p-3 rounded-xl bg-red-500/10 border border-red-500/40 text-red-400 text-sm"
        >
          {error}
        </div>
      )}

      {actionBanner && (
        <div
          role="status"
          className="mb-6 p-3 rounded-xl bg-neon-green/10 border border-neon-green/40 text-neon-green text-sm"
        >
          {actionBanner}
        </div>
      )}

      <div className="flex gap-1 mb-8 border-b border-gray-800 overflow-x-auto">
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSection(tab.id)}
              className={`relative flex items-center gap-1.5 px-3 sm:px-5 py-3 text-xs sm:text-sm font-semibold tracking-wider uppercase whitespace-nowrap transition-colors ${
                isActive
                  ? 'text-neon-green'
                  : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              <Icon size={15} />
              {tab.label}
              {tab.count !== undefined && (
                <span className="ml-1 px-1.5 py-0.5 text-[10px] bg-white/10 rounded-full">
                  {tab.count}
                </span>
              )}
              {isActive && (
                <motion.div
                  layoutId="adminTabUnderline"
                  className="absolute bottom-0 left-0 right-0 h-[2px] bg-neon-green shadow-[0_0_8px_rgba(0,255,159,0.6)]"
                  transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                />
              )}
            </button>
          );
        })}
      </div>

      {activeSection === 'overview' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 md:gap-6 mb-8">
            <div className="glass-panel p-5 md:p-6">
              <p className="text-gray-400 text-xs md:text-sm font-semibold uppercase tracking-wider mb-2">
                Total Scans
              </p>
              <h2 className="text-4xl md:text-5xl font-bold text-white">
                {stats.totalScans}
              </h2>
            </div>
            <div className="glass-panel p-5 md:p-6 border-b-4 border-b-neon-red">
              <p className="text-gray-400 text-xs md:text-sm font-semibold uppercase tracking-wider mb-2 flex items-center gap-2">
                <ShieldAlert size={14} className="text-neon-red" /> Threats Blocked
              </p>
              <h2 className="text-4xl md:text-5xl font-bold text-neon-red">
                {stats.riskDistribution?.Scam || 0}
              </h2>
            </div>
            <div className="glass-panel p-5 md:p-6">
              <p className="text-gray-400 text-xs md:text-sm font-semibold uppercase tracking-wider mb-2">
                {isAdmin ? 'Registered Users' : 'Safe Interactions'}
              </p>
              <h2 className="text-4xl md:text-5xl font-bold text-white">
                {isAdmin ? users.length : stats.riskDistribution?.Safe || 0}
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 md:gap-8 mb-8">
            <div className="glass-panel p-5 md:p-6 min-h-[350px] flex flex-col">
              <h3 className="text-lg md:text-xl font-semibold text-white mb-4 border-b border-white/10 pb-2">
                Risk Distribution
              </h3>
              <div className="flex-1 w-full relative min-h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={100}
                      paddingAngle={5}
                      dataKey="value"
                      stroke="none"
                    >
                      {pieData.map((entry, i) => (
                        <Cell key={i} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#111',
                        border: '1px solid #333',
                        borderRadius: '8px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none">
                  <p className="text-gray-400 text-[10px] uppercase tracking-widest">
                    {isAdmin ? 'Global' : 'My'}
                  </p>
                  <p className="text-white text-xl font-bold">Threats</p>
                </div>
              </div>
            </div>

            <div className="glass-panel p-5 md:p-6 min-h-[350px] flex flex-col">
              <h3 className="text-lg md:text-xl font-semibold text-white mb-4 border-b border-white/10 pb-2 flex items-center justify-between">
                <span>Input Vectors</span>
                <Smartphone size={18} className="text-gray-400" />
              </h3>
              <div className="flex-1 w-full min-h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={barData}
                    margin={{ top: 20, right: 30, left: 0, bottom: 5 }}
                  >
                    <XAxis
                      dataKey="name"
                      stroke="#666"
                      tick={{ fill: '#aaa', fontSize: 12 }}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                      contentStyle={{
                        backgroundColor: '#111',
                        border: '1px solid #333',
                        borderRadius: '8px',
                      }}
                    />
                    <Bar dataKey="count" fill="#4B90FF" radius={[8, 8, 0, 0]} maxBarSize={60}>
                      {barData.map((_, i) => (
                        <Cell key={i} fill={i === 0 ? '#4B90FF' : '#B84BFF'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="glass-panel p-5 md:p-6 min-h-[300px]">
            <h3 className="text-lg md:text-xl font-semibold text-white mb-4 border-b border-white/10 pb-2">
              7-Day Scan Volume
            </h3>
            <div className="w-full h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={timelineData}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(255,255,255,0.1)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    stroke="#666"
                    tick={{ fill: '#aaa', fontSize: 12 }}
                  />
                  <YAxis
                    stroke="#666"
                    tick={{ fill: '#aaa', fontSize: 12 }}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#111',
                      border: '1px solid #333',
                      borderRadius: '8px',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="count"
                    stroke="#00FF9F"
                    strokeWidth={3}
                    dot={{ r: 5, fill: '#00FF9F', strokeWidth: 0 }}
                    activeDot={{ r: 8 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {!isAdmin && (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={handleRequestDeletion}
                className="flex items-center gap-2 text-red-400 hover:text-red-300 border border-red-500/30 hover:bg-red-500/10 px-6 py-3 rounded-lg text-sm font-semibold transition-colors"
              >
                <Trash2 size={16} /> Request Account Deletion
              </button>
            </div>
          )}
        </motion.div>
      )}

      {isAdmin && activeSection === 'users' && (
        <div className="glass-panel overflow-hidden">
          <div className="p-4 md:p-6 border-b border-white/10 flex items-center justify-between">
            <h3 className="text-lg md:text-xl font-semibold text-white flex items-center gap-2">
              <Users size={20} className="text-neon-green" /> Registered Users
            </h3>
            <span className="text-xs text-gray-500 bg-white/5 px-3 py-1 rounded-full">
              {users.length} total
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-gray-500 text-xs uppercase tracking-wider border-b border-white/5">
                  <th className="px-6 py-4">Name</th>
                  <th className="px-6 py-4">Email</th>
                  <th className="px-6 py-4">Role</th>
                  <th className="px-6 py-4">Joined</th>
                  <th className="px-6 py-4">Scans</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr
                    key={u.id}
                    className="border-b border-white/5 hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="px-6 py-4 text-white font-medium text-sm">
                      {u.fullName}
                    </td>
                    <td className="px-6 py-4 text-gray-400 text-sm">{u.email}</td>
                    <td className="px-6 py-4 text-xs uppercase font-mono text-gray-300">
                      {u.role}
                    </td>
                    <td className="px-6 py-4 text-gray-500 text-sm">
                      {formatDate(u.createdAt)}
                    </td>
                    <td className="px-6 py-4">
                      <span className="bg-white/10 text-white text-xs font-bold px-2.5 py-1 rounded-full">
                        {u.scanCount}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-xs text-gray-400">
                      {u.accountStatus}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteUser(u.id)}
                        aria-label={`Delete user ${u.email}`}
                        className="text-gray-500 hover:text-red-400 transition-colors p-2 rounded-full hover:bg-red-500/10"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {isAdmin && activeSection === 'deletion-requests' && (
        <div className="glass-panel overflow-hidden">
          <div className="p-4 md:p-6 border-b border-white/10 flex items-center justify-between bg-red-500/5">
            <h3 className="text-lg md:text-xl font-semibold text-white flex items-center gap-2">
              <FileWarning size={20} className="text-red-400" /> DPDP Deletion Queue
            </h3>
            <span className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 px-3 py-1 rounded-full font-bold">
              {pendingDeletionCount} Pending
            </span>
          </div>

          {deletionRequests.length === 0 ? (
            <div className="p-8 text-center text-gray-400">
              <ShieldAlert
                size={48}
                className="mx-auto text-gray-600 mb-4 opacity-50"
              />
              <p className="text-lg">No deletion requests.</p>
            </div>
          ) : (
            <div className="divide-y divide-white/5 max-h-[600px] overflow-y-auto">
              {deletionRequests.map((req) => (
                <div
                  key={req.id}
                  className="px-4 md:px-6 py-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-white font-medium">
                        {req.fullName || 'User'}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] bg-red-500/20 text-red-400 font-bold uppercase">
                        {req.status}
                      </span>
                    </div>
                    <p className="text-gray-400 text-sm">{req.email}</p>
                    <p className="text-gray-500 text-xs mt-1 flex items-center gap-1">
                      <Clock size={12} /> Requested: {formatDate(req.requestedAt)}
                    </p>
                  </div>

                  {req.status === 'pending' && req.userId && (
                    <button
                      type="button"
                      onClick={() => handleDeleteUser(req.userId)}
                      className="flex items-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 px-4 py-2 rounded-lg transition-colors font-semibold text-sm"
                    >
                      <Trash2 size={16} /> Approve & Delete Data
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
