package com.gramseva.repository;

import com.gramseva.entity.Complaint;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.List;

public interface ComplaintRepository extends JpaRepository<Complaint, String> {
    List<Complaint> findTop6ByOrderByCreatedAtDesc();

    @Query("""
        SELECT c FROM Complaint c JOIN c.citizen u
        WHERE (:search IS NULL OR LOWER(c.complaintId) LIKE LOWER(CONCAT('%', :search, '%'))
               OR LOWER(c.title) LIKE LOWER(CONCAT('%', :search, '%'))
               OR LOWER(c.location) LIKE LOWER(CONCAT('%', :search, '%'))
               OR LOWER(u.fullName) LIKE LOWER(CONCAT('%', :search, '%')))
          AND (:category IS NULL OR c.category = :category)
          AND (:priority IS NULL OR c.priority = :priority)
          AND (:village IS NULL OR c.villageName = :village)
          AND (:status IS NULL OR c.status = :status)
        ORDER BY c.createdAt DESC
    """)
    List<Complaint> searchAndFilter(
        @Param("search") String search,
        @Param("category") String category,
        @Param("priority") String priority,
        @Param("village") String village,
        @Param("status") String status
    );
}
