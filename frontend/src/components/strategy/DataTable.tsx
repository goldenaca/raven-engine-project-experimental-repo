import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

interface DataTableProps {
  headers: string[];
  rows: (string | number)[][];
  caption?: string;
  highlightFirst?: boolean;
}

export default function DataTable({ headers, rows, caption, highlightFirst = false }: DataTableProps) {
  return (
    <Table>
      {caption && <TableCaption>{caption}</TableCaption>}
      <TableHeader>
        <TableRow className="border-border">
          {headers.map((h, i) => (
            <TableHead key={i} className={cn(i === 0 && "font-semibold")}>
              {h}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, ri) => (
          <TableRow key={ri} className="border-border">
            {row.map((cell, ci) => (
              <TableCell
                key={ci}
                className={cn(
                  ci === 0 && highlightFirst && "font-medium text-foreground",
                  typeof cell === "string" && cell.includes("+") && ci > 0 && "text-green-500",
                  typeof cell === "string" && cell.startsWith("-") && ci > 0 && "text-red-500",
                )}
              >
                {cell}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
