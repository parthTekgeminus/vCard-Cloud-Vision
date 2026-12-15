import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Star,
  Search,
  ContactRound,
  Download,
  ChevronRight,
  Plus,
  X,
  ChevronLeft,
} from "lucide-react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { FadeIn } from "@/components/bizscan-motion";
import { Button } from "@/components/ui/button";
import { CardRow } from "@/components/CardRow";
import { getContacts, getStarredContacts } from "@/api";
import { buildVCard, downloadTextFile } from "@/utils/vcard";
import type { Contact } from "@/types";

const PAGE_SIZE = 30;

export default function Contacts({
  filter = "all",
}: {
  filter?: "all" | "starred";
}) {
  const starred = filter === "starred";
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);

  // Reset search & pagination when toggling between All and Starred views
  useEffect(() => {
    setSearchInput("");
    setSearch("");
    setSkip(0);
  }, [starred]);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setSkip(0);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isPending, error } = useQuery({
    queryKey: ["cards", starred, search, skip],
    queryFn: () =>
      starred
        ? getStarredContacts(search || undefined, skip, PAGE_SIZE)
        : getContacts(search || undefined, skip, PAGE_SIZE),
  });

  async function exportAll() {
    try {
      const rows: Contact[] = [];
      let offset = 0;
      while (true) {
        const result = starred
          ? await getStarredContacts(search || undefined, offset, 100)
          : await getContacts(search || undefined, offset, 100);
        rows.push(...result.contacts);
        offset += result.contacts.length;
        if (offset >= result.total || !result.contacts.length) break;
      }
      downloadTextFile(
        rows.map(buildVCard).join("\r\n"),
        starred ? "starred-contacts.vcf" : "bizscan-contacts.vcf",
      );
    } catch {
      toast.error("Could not export contacts");
    }
  }

  const total = data?.total || 0;
  const Lead = starred ? Star : ContactRound;

  return (
    <main className="page wide">
      <FadeIn>
        <div className="page-heading">
          <div className="heading-lead">
            <span
              className={`icon-tile lg ${starred ? "tone-warning" : "tone-primary"}`}
            >
              <Lead />
            </span>
            <div>
              <h1>{starred ? "Starred" : "My Cards"}</h1>
              <p className="muted">
                {starred
                  ? "Your most important connections"
                  : "Your saved business contacts"}
              </p>
            </div>
          </div>
          <Button asChild size="sm">
            <Link to="/contacts/new">
              <Plus />
              Add Card
            </Link>
          </Button>
        </div>

        <div className="list-bar">
          <search className="search">
            <Search />
            <input
              type="search"
              aria-label="Search contacts"
              placeholder="Search name or company"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                className="search-clear"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                  setSkip(0);
                }}
              >
                <X />
              </button>
            )}
          </search>
          <div className="toolbar">
            <p className="count-badge">
              {total} {total === 1 ? "contact" : "contacts"}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!total}
              onClick={exportAll}
            >
              <Download />
              Export
            </Button>
          </div>
        </div>
      </FadeIn>

      {isPending ? (
        <div
          className="contact-grid"
          aria-busy="true"
          aria-label="Loading contacts"
        >
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div className="row skeleton-row" key={i}>
              <span className="skeleton avatar" />
              <span className="skeleton-lines">
                <span className="skeleton" />
                <span className="skeleton short" />
              </span>
            </div>
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="error-notice">
          {error instanceof Error ? error.message : "Could not load contacts"}
        </p>
      ) : data?.contacts.length ? (
        <div className="contact-grid">
          {data.contacts.map((c, i) => (
            <motion.div
              key={c.contact_id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: Math.min(i, 12) * 0.03 }}
            >
              <CardRow contact={c} />
            </motion.div>
          ))}
        </div>
      ) : (
        <FadeIn>
          <div className="empty tall">
            <span
              className={`icon-tile lg ${starred ? "tone-warning" : "tone-primary"}`}
            >
              <Lead />
            </span>
            <h3>
              {search
                ? "No matching cards"
                : starred
                  ? "No starred cards yet"
                  : "No business cards yet"}
            </h3>
            <p>
              {search
                ? "Try a different name or company."
                : starred
                  ? "Your starred contacts will appear here."
                  : "Your saved connections will appear here."}
            </p>
            {!search && !starred && (
              <Button asChild variant="link">
                <Link to="/scan?mode=upload">
                  Scan a business card <ChevronRight />
                </Link>
              </Button>
            )}
          </div>
        </FadeIn>
      )}

      {Boolean(data && data.total > PAGE_SIZE) && (
        <div className="pager">
          <Button
            type="button"
            variant="outline"
            disabled={!skip}
            onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}
          >
            <ChevronLeft />
            Previous
          </Button>
          <span className="muted">
            {skip + 1}–{Math.min(skip + PAGE_SIZE, total)} of {total}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={skip + PAGE_SIZE >= total}
            onClick={() => setSkip(skip + PAGE_SIZE)}
          >
            Next
            <ChevronRight />
          </Button>
        </div>
      )}
    </main>
  );
}
