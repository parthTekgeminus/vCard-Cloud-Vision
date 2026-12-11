import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Star, Download, Mail, Phone } from "lucide-react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { updateContact } from "@/api";
import { buildVCard, downloadTextFile } from "@/utils/vcard";
import type { Contact } from "@/types";

export function CardRow({ contact }: { contact: Contact }) {
  const queryClient = useQueryClient();

  async function toggleStar() {
    try {
      await updateContact(contact.contact_id, { is_starred: !contact.is_starred });
      queryClient.invalidateQueries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update card");
    }
  }

  const title = contact.person?.display_name || contact.organization?.name || "Business Card";
  const email = contact.emails?.[0]?.value;
  const phone = contact.phones?.[0]?.normalized || contact.phones?.[0]?.raw;
  const toneIndex = [...title].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 5;
  const tone = "abcde"[toneIndex] || "a";

  return (
    <motion.article
      className="row contact-card"
      layout="position"
      whileHover={{ y: -2 }}
      transition={{ duration: 0.2 }}
    >
      <Link
        to={`/contacts/${contact.contact_id}`}
        className={`avatar avatar-${tone}`}
        aria-label={`Open ${title}`}
      >
        {title.slice(0, 2).toUpperCase()}
      </Link>

      <Link to={`/contacts/${contact.contact_id}`} className="row-info">
        <h3>{title}</h3>
        <p className="muted">
          {[contact.organization?.job_title, contact.organization?.name]
            .filter((v) => v && v !== title)
            .join(" · ") || "Contact"}
        </p>
        {(email || phone) && (
          <div className="contact-meta">
            {email && (
              <span>
                <Mail />
                {email}
              </span>
            )}
            {phone && (
              <span>
                <Phone />
                {phone}
              </span>
            )}
          </div>
        )}
      </Link>

      <div className="row-actions">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={contact.is_starred ? "Unstar card" : "Star card"}
          title={contact.is_starred ? "Unstar card" : "Star card"}
          className={contact.is_starred ? "starred" : ""}
          onClick={toggleStar}
        >
          <motion.span
            key={String(Boolean(contact.is_starred))}
            initial={{ scale: 0.6, rotate: -20 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 18 }}
            className="inline-flex"
          >
            <Star />
          </motion.span>
        </Button>

        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Download contact"
          title="Download contact"
          onClick={() =>
            downloadTextFile(
              buildVCard(contact),
              `${contact.person?.display_name || contact.organization?.name || "contact"}.vcf`,
            )
          }
        >
          <Download />
        </Button>
      </div>
    </motion.article>
  );
}
