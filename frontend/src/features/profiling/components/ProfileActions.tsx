import { Link } from "react-router-dom";

/** Keep record operations visible and accessible. */
export function ProfileActions({
  to,
  name,
  archived,
  edit,
  remove,
  restore,
}: {
  to: string;
  name: string;
  archived: boolean;
  edit: () => void;
  remove: () => void;
  restore: () => void;
}) {
  return (
    <div className="profile-actions">
      <Link to={to} aria-label={`View ${name}`}>
        View
      </Link>

      <button type="button" onClick={edit} aria-label={`Edit ${name}`}>
        Edit
      </button>

      {archived ? (
        <button type="button" onClick={restore} aria-label={`Restore ${name}`}>
          Restore
        </button>
      ) : (
        <button
          type="button"
          className="danger"
          onClick={remove}
          aria-label={`Archive ${name}`}
        >
          Archive
        </button>
      )}
    </div>
  );
}
