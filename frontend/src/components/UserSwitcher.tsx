export const USERS = [
  { id: 'asha', name: 'Asha' },
  { id: 'ben', name: 'Ben' },
];

interface UserSwitcherProps {
  userId: string;
  onChange: (userId: string) => void;
}

/** Mocked users. Open two windows with different users to compete for the same tickets. */
export function UserSwitcher({ userId, onChange }: UserSwitcherProps) {
  return (
    <label className="user-switcher">
      Demo: viewing as
      <select value={userId} onChange={(event) => onChange(event.target.value)}>
        {USERS.map((user) => (
          <option key={user.id} value={user.id}>
            {user.name}
          </option>
        ))}
      </select>
    </label>
  );
}
