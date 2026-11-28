package com.gramseva.repository;

import com.gramseva.entity.ComplaintHistory;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ComplaintHistoryRepository extends JpaRepository<ComplaintHistory, Long> {
    List<ComplaintHistory> findByComplaint_ComplaintIdOrderByUpdatedAtAscHistoryIdAsc(String complaintId);
}
