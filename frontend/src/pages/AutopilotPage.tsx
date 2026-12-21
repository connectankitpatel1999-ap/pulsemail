import React from 'react';
import { AutopilotDashboard } from '../features/autopilot/components/AutopilotDashboard';
import { User } from '../types';

export const AutopilotPage: React.FC<{
  user: User;
  onNavigateInbox?: () => void;
}> = ({ user, onNavigateInbox }) => {
  return <AutopilotDashboard user={user} onNavigateInbox={onNavigateInbox} />;
};
