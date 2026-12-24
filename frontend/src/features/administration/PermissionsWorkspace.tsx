import { useState } from "react";
import RolePolicyViewer from "./RolePolicyViewer";
import IndividualPermissionViewer from "./IndividualPermissionViewer";

export default function PermissionsWorkspace({
  username,
}: {
  username: string;
}) {
  const [section, setSection] = useState<"roles" | "individual">("roles");

  return (
    <div className="bims-permissions-workspace">
      <div className="bims-permission-tabs" role="group" aria-label="Permission views">
        <button
          type="button"
          aria-pressed={section === "roles"}
          onClick={() => setSection("roles")}
        >
          Role policies
        </button>
        <button
          type="button"
          aria-pressed={section === "individual"}
          onClick={() => setSection("individual")}
        >
          Individual permissions
        </button>
      </div>

      {section === "roles" ? (
        <RolePolicyViewer username={username} />
      ) : (
        <IndividualPermissionViewer username={username} />
      )}
    </div>
  );
}
